import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appFor, lastCode, testContext, tinyJpeg, type TestCtx } from './helpers';
import { runFusion } from '../src/services/crowding';
import { csvCell } from '../src/services/dashboard';
import { claimRun } from '../src/services/config-store';
import { tick } from '../src/jobs';
import { appImage, appVersion, loadConfig } from '../src/config';

let ctx: TestCtx;
let app: ReturnType<typeof appFor>;
const H = { 'X-UBite': '1' };

beforeEach(async () => {
  ctx = await testContext();
  app = appFor(ctx);
});
afterEach(async () => { await ctx.db.close(); });

async function signIn(email: string) {
  const agent = request.agent(app);
  await agent.post('/api/auth/request-code').set(H).send({ email }).expect(200);
  const res = await agent.post('/api/auth/verify').set(H).send({ email, code: lastCode(ctx, email) }).expect(200);
  return { agent, me: res.body };
}

async function dish(name: string, category = 'main', bani = 1500) {
  return (await ctx.db.query<{ id: string }>('INSERT INTO dishes (name_ro, name_en, category, default_price_bani) VALUES ($1, $1, $2, $3) RETURNING id', [name, category, bani])).rows[0].id;
}

describe('sign-in by email code (docs/10)', () => {
  it('accepts only UB addresses for new accounts, without saying which outside ones have one', async () => {
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('dccas.office@gmail.com', 'dccas_admin')");
    const nobody = await request(app).post('/api/auth/request-code').set(H).send({ email: 'someone@gmail.com' });
    const staff = await request(app).post('/api/auth/request-code').set(H).send({ email: 'dccas.office@gmail.com' });
    expect(nobody.status).toBe(staff.status);
    expect(nobody.body).toEqual(staff.body);
    expect(nobody.body).toEqual({ sent: true, expiresIn: 600 });
    // Only the account got an email; the outside address got nothing, and no account.
    expect(ctx.sent.map((m) => m.to)).toEqual(['dccas.office@gmail.com']);
    for (let i = 0; i < 2; i++) await request(app).post('/api/auth/request-code').set(H).send({ email: 'someone@gmail.com' });
    const fourth = await request(app).post('/api/auth/request-code').set(H).send({ email: 'someone@gmail.com' });
    expect(fourth.body.error).toBe('too_many_codes'); // the same limits as an account
    const guess = await request(app).post('/api/auth/verify').set(H).send({ email: 'someone@gmail.com', code: '123456' });
    expect(guess.body.error).toBe('code_wrong');
    expect((await ctx.db.query("SELECT 1 FROM users WHERE email = 'someone@gmail.com'")).rowCount).toBe(0);
  });

  it('holds accounts for every UB domain in the database too, and nothing else', async () => {
    // The address rule itself is unit-tested in packages/shared; this is migration 002.
    const add = (email: string) => ctx.db.query("INSERT INTO users (email, role) VALUES ($1, 'student')", [email]);
    for (const email of ['ana.pop@s.unibuc.ro', 'maria.pop@g.unibuc.ro', 'secretariat@unibuc.ro', 'ion@fmi.unibuc.ro']) await add(email);
    await expect(add('someone@gmail.com')).rejects.toThrow(/student_domain/);
  });

  it('signs a student in with the six-digit code and sets an httpOnly cookie', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/request-code').set(H).send({ email: 'Ana.Pop@s.unibuc.ro' }).expect(200);
    const res = await agent.post('/api/auth/verify').set(H).send({ email: 'ana.pop@s.unibuc.ro', code: lastCode(ctx, 'ana.pop@s.unibuc.ro') }).expect(200);
    expect(res.body.role).toBe('student');
    expect(String(res.headers['set-cookie'])).toMatch(/ubite_session=.*HttpOnly.*SameSite=Lax/i);
    const me = await agent.get('/api/me').expect(200);
    expect(me.body.email).toBe('ana.pop@s.unibuc.ro');
  });

  it('throttles wrong codes and burns the code after five', async () => {
    const email = 'ana.pop@s.unibuc.ro';
    await request(app).post('/api/auth/request-code').set(H).send({ email }).expect(200);
    const wrong = lastCode(ctx, email) === '000000' ? '111111' : '000000';
    const first = await request(app).post('/api/auth/verify').set(H).send({ email, code: wrong });
    expect(first.body.error).toBe('code_wrong');
    const second = await request(app).post('/api/auth/verify').set(H).send({ email, code: wrong });
    expect(second.status).toBe(429);
    expect(second.body.error).toBe('slow_down');
  });

  it('lets a pre-created staff account in with its own domain', async () => {
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('cantinakogalniceanu@unibuc.ro', 'canteen_staff')");
    const { me } = await signIn('cantinakogalniceanu@unibuc.ro');
    expect(me.role).toBe('canteen_staff');
  });

  it('refuses state changes without the X-UBite header', async () => {
    const r = await request(app).post('/api/auth/request-code').send({ email: 'ana.pop@s.unibuc.ro' });
    expect(r.status).toBe(403);
  });
});

describe('health', () => {
  it('names the deployed commit, from the GIT_SHA build argument or Vercel', async () => {
    const plain = await request(app).get('/api/health').expect(200);
    expect(plain.body).toMatchObject({ ok: true, version: 'unknown' });
    const built = await testContext({ GIT_SHA: '29c7f7b' });
    try {
      expect((await request(appFor(built)).get('/api/health').expect(200)).body.version).toBe('29c7f7b');
    } finally { await built.db.close(); }
    const sha = 'e588810'.padEnd(40, '0');
    expect(appVersion(loadConfig({ NODE_ENV: 'test', VERCEL_GIT_COMMIT_SHA: sha }))).toBe(sha);
    expect(appVersion(loadConfig({ NODE_ENV: 'test', GIT_SHA: '<script>' }))).toBe('unknown');
  });

  it('names the signed image it runs, only as a digest reference (deploy/cd.sh)', async () => {
    expect((await request(app).get('/api/health').expect(200)).body.image).toBeNull();
    const ref = `ghcr.io/shers0a/ubite@sha256:${'ab'.repeat(32)}`;
    expect(appImage(loadConfig({ NODE_ENV: 'test', IMAGE: ref }))).toBe(ref);
    for (const bad of ['localhost/ubite_app:latest', 'ghcr.io/shers0a/ubite:main', `${ref}<script>`, '']) {
      expect(appImage(loadConfig({ NODE_ENV: 'test', IMAGE: bad })), bad).toBeNull();
    }
  });
});

describe('menu (docs/03 F1)', () => {
  it('answers a day that does not exist with 400, never 500', async () => {
    for (const day of ['2026-13-45', '2026-02-30', '2026-00-10', '0000-01-01', 'azi', '2026-1-5']) {
      const r = await request(app).get(`/api/menu/${day}`);
      expect(r.status, day).toBe(400);
      expect(r.body.error).toBe('invalid_date');
    }
    expect((await request(app).get('/api/menu/2028-02-29').expect(404)).body.error).toBe('no_menu');
    // The same check guards every date the API reads: the dashboard's range too.
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('dccas@unibuc.ro', 'dccas_admin')");
    const d = await signIn('dccas@unibuc.ro');
    expect((await d.agent.get('/api/dashboard/summary?from=2026-13-45').expect(422)).body.error).toBe('invalid_request');
  });

  it('shows the previous menu, marked outdated, when today is not published', async () => {
    const id = await dish('Ciorbă de perișoare', 'soup', 900);
    const m = await ctx.db.query<{ id: string }>("INSERT INTO daily_menus (service_date, published_at) VALUES ('2026-10-12', now()) RETURNING id");
    await ctx.db.query('INSERT INTO daily_menu_items (daily_menu_id, dish_id, price_bani) VALUES ($1, $2, 900)', [m.rows[0].id, id]);
    const r = await request(app).get('/api/menu/today').expect(200);
    expect(r.body.today).toBe('2026-10-13');
    expect(r.body.outdated).toBe(true);
    expect(r.body.menu.serviceDate).toBe('2026-10-12');
    expect(r.body.menu.items[0].dish.nameRo).toBe('Ciorbă de perișoare');
    expect(r.body.menu.items[0].portionsPrepared).toBeUndefined();
  });

  it('staff publish in one action; students see it at once', async () => {
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('cantina@unibuc.ro', 'canteen_staff')");
    const { agent } = await signIn('cantina@unibuc.ro');
    const soup = await dish('Supă cremă de legume', 'soup', 800);
    const main = await dish('Musaca de legume', 'main', 1400);
    const draft = await agent.get('/api/staff/menu').expect(200);
    expect(draft.body.catalogue).toHaveLength(2);
    await agent.post('/api/staff/menu').set(H).send({ items: [{ dishId: main, priceBani: 1500, portionsPrepared: 90 }, { dishId: soup, priceBani: 800 }] }).expect(200);
    const r = await request(app).get('/api/menu/today').expect(200);
    expect(r.body.outdated).toBe(false);
    expect(r.body.menu.items.map((i: any) => i.dish.nameRo)).toEqual(['Supă cremă de legume', 'Musaca de legume']);
    expect(r.body.menu.items[1].priceBani).toBe(1500);
  });

  it('a menu published the evening before is pushed at 09:00 on its day, once', async () => {
    const pushed: string[] = [];
    ctx.push = { enabled: true, publicKey: 'k', async sendToUsers(_db, ids, msg) { pushed.push(msg('ro').title); return ids.length; } };
    const student = (await ctx.db.query<{ id: string }>("INSERT INTO users (email, role) VALUES ('ana.pop@s.unibuc.ro', 'student') RETURNING id")).rows[0].id;
    await ctx.db.query('INSERT INTO notification_prefs (user_id) VALUES ($1)', [student]);
    await ctx.db.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, 'https://fcm.googleapis.com/x', 'p', 'a')", [student]);
    const papanasi = await dish('Papanași', 'dessert', 900);
    await ctx.db.query('INSERT INTO favorites (user_id, dish_id) VALUES ($1, $2)', [student, papanasi]);
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('cantina@unibuc.ro', 'canteen_staff')");
    const { agent } = await signIn('cantina@unibuc.ro');

    ctx.setNow('2026-10-13T15:00:00Z'); // Tuesday 18:00: the canteen's email with Wednesday's menu
    const r = await agent.post('/api/staff/menu').set(H).send({ date: '2026-10-14', items: [{ dishId: papanasi, priceBani: 900 }] }).expect(200);
    expect(r.body.notified).toBe(0);
    await claimRun(ctx.db, 'nightly:2026-10-14');
    ctx.setNow('2026-10-14T05:30:00Z'); // 08:30
    await tick(ctx);
    expect(pushed).toEqual([]);
    ctx.setNow('2026-10-14T06:01:00Z'); // 09:01
    await tick(ctx);
    await tick(ctx);
    expect(pushed).toEqual(['Meniul de azi e publicat', 'Felul tău preferat e azi în meniu']);
  });

  it('DCCAS can publish the menu as well (D-31)', async () => {
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('dccas@unibuc.ro', 'dccas_admin')");
    const { agent } = await signIn('dccas@unibuc.ro');
    const soup = await dish('Supă cremă de legume', 'soup', 800);
    await agent.get('/api/staff/menu').expect(200);
    await agent.post('/api/staff/menu').set(H).send({ items: [{ dishId: soup, priceBani: 800 }] }).expect(200);
    const r = await request(app).get('/api/menu/today').expect(200);
    expect(r.body.menu.items.map((i: any) => i.dish.nameRo)).toEqual(['Supă cremă de legume']);
  });

  it('students cannot publish', async () => {
    const { agent } = await signIn('ana.pop@s.unibuc.ro');
    const r = await agent.post('/api/staff/menu').set(H).send({ items: [] });
    expect(r.status).toBe(403);
  });
});

describe('wait reports (docs/03 F6, docs/07)', () => {
  it('accepts a report in opening hours and moves the estimate', async () => {
    const r = await request(app).post('/api/crowding/report').set(H).send({ waitedMinutes: 7 }).expect(200);
    expect(r.body.accepted).toBe(true);
    expect(r.body.estimate.waitMinutes).toBe(7);
    expect(r.body.estimate.level).toBe('moderate');
    expect(r.body.estimate.quality).toBe('degraded'); // one anonymous report: half weight
  });

  it('rejects reports outside opening hours outright', async () => {
    ctx.setNow('2026-10-13T16:00:00Z'); // 19:00 local
    const r = await request(app).post('/api/crowding/report').set(H).send({ waitedMinutes: 5 });
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('closed');
  });

  it('keeps one accepted report per student per hour', async () => {
    const { agent } = await signIn('ana.pop@s.unibuc.ro');
    await agent.post('/api/crowding/report').set(H).send({ waitedMinutes: 4 }).expect(200);
    const again = await agent.post('/api/crowding/report').set(H).send({ waitedMinutes: 4 });
    expect(again.status).toBe(429);
    expect(again.body.error).toBe('already_reported');
  });

  it('preserves the original time of an offline-queued report', async () => {
    await request(app).post('/api/crowding/report').set(H).send({ waitedMinutes: 3, clientReportedAt: '2026-10-13T09:10:00Z' }).expect(200);
    const row = await ctx.db.query<{ client_reported_at: Date }>('SELECT client_reported_at FROM wait_reports');
    expect(row.rows[0].client_reported_at.toISOString()).toBe('2026-10-13T09:10:00.000Z');
  });

  it('says "closed" instead of a stale number after hours', async () => {
    await request(app).post('/api/crowding/report').set(H).send({ waitedMinutes: 6 }).expect(200);
    ctx.setNow('2026-10-13T15:30:00Z');
    const r = await request(app).get('/api/crowding/current').expect(200);
    expect(r.body.open).toBe(false);
    expect(r.body.level).toBeNull();
  });
});

describe('camera observations (docs/06 services/vision)', () => {
  it('needs the rotatable service token', async () => {
    await request(app).post('/api/vision/observations').send({ zone: 'queue', person_count: 12 }).expect(401);
    await request(app).post('/api/vision/observations').set('Authorization', 'Bearer vision-test-token')
      .send({ timestamp: ctx.now().getTime() / 1000, zone: 'queue', person_count: 40, confidence: 0.8 }).expect(202);
    const f = await runFusion(ctx);
    expect(f?.result.cameraWeight).toBeCloseTo(0.7, 6);
    expect(f?.result.waitMinutes).toBeCloseTo(4.5, 6); // prior: 0.1 × 40 + 0.5
  });
});

describe('camera live view (docs/11, the live-view exception)', () => {
  const V = { Authorization: 'Bearer vision-test-token' };
  const LIVE = 'application/vnd.ubite.live+json';
  const observe = () => request(app).post('/api/vision/observations').set(V)
    .send({ timestamp: ctx.now().getTime() / 1000, zone: 'queue', person_count: 2 }).expect(202);
  const frame = async (camera = 'Canal 301') => ({
    camera, observed_at: ctx.now().toISOString(), width: 1920, height: 1080, person_count: 1,
    zone: [[0.1, 0.2], [0.9, 0.2], [0.9, 1], [0.1, 1]],
    detections: [{ box: [0.2, 0.3, 0.3, 0.9], score: 0.81, kind: 'queue' }, { box: [0.6, 0.1, 0.65, 0.3], score: 0.52, kind: null }],
    jpeg: (await tinyJpeg()).toString('base64'),
  });
  const admin = async () => {
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('admin@unibuc.ro', 'tech_admin')");
    return signIn('admin@unibuc.ro');
  };

  it('is for the tech team only', async () => {
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('dccas@unibuc.ro', 'dccas_admin')");
    const d = await signIn('dccas@unibuc.ro');
    await d.agent.post('/api/admin/camera/live').set(H).expect(403);
    await d.agent.get('/api/admin/camera/live').expect(403);
    await request(app).post('/api/vision/live').set('Content-Type', LIVE).send(await frame()).expect(401);
    // Cross-site requests cannot set the custom header: opening and closing need it (CSRF guard in app.ts).
    const { agent } = await admin();
    expect((await agent.post('/api/admin/camera/live').expect(403)).body.error).toBe('missing_header');
    expect((await agent.delete('/api/admin/camera/live').expect(403)).body.error).toBe('missing_header');
  });

  it('asks for frames only while a view is open, and keeps none when nobody watches', async () => {
    expect((await observe()).body.live).toBe(false);
    await request(app).post('/api/vision/live').set(V).set('Content-Type', LIVE).send(await frame()).expect(204);

    const { agent, me } = await admin();
    const opened = await agent.post('/api/admin/camera/live').set(H).expect(200);
    expect(opened.body).toMatchObject({ open: true, frames: [], everySeconds: 5 });
    expect(opened.body.closesAt).toBe(new Date(ctx.now().getTime() + 5 * 60_000).toISOString());
    expect(opened.body.recent).toEqual([{ email: 'admin@unibuc.ro', openedAt: ctx.now().toISOString() }]);
    expect((await observe()).body.live).toBe(true);

    await request(app).post('/api/vision/live').set(V).set('Content-Type', LIVE).send(await frame()).expect(202);
    const s = await agent.get('/api/admin/camera/live').expect(200);
    expect(s.headers['cache-control']).toBe('no-store');
    expect(s.body.frames).toHaveLength(1);
    expect(s.body.frames[0]).toMatchObject({ camera: 'Canal 301', personCount: 1, width: 1920, detections: [{ kind: 'queue' }, { kind: null }] });
    expect(s.body.frames[0].image).toMatch(/^data:image\/jpeg;base64,\/9j\//);

    // The record says who and when, never what was seen; no table holds an image.
    const log = await ctx.db.query('SELECT * FROM camera_live_views');
    expect(log.rows).toEqual([{ id: expect.anything(), user_id: me.id, opened_at: expect.any(Date) }]);

    await agent.delete('/api/admin/camera/live').set(H).expect(204);
    expect((await observe()).body.live).toBe(false);
    expect((await agent.get('/api/admin/camera/live').expect(200)).body).toMatchObject({ open: false, frames: [] });
  });

  it('closes itself after five minutes, and forgets a frame after fifteen seconds', async () => {
    const { agent } = await admin();
    await agent.post('/api/admin/camera/live').set(H).expect(200);
    await request(app).post('/api/vision/live').set(V).set('Content-Type', LIVE).send(await frame()).expect(202);
    const t0 = ctx.now().getTime();
    const at = (ms: number) => ctx.setNow(new Date(t0 + ms).toISOString());

    at(16_000);
    expect((await agent.get('/api/admin/camera/live').expect(200)).body.frames).toEqual([]);
    for (let ms = 30_000; ms < 5 * 60_000; ms += 15_000) {   // the page keeps asking
      at(ms);
      expect((await agent.get('/api/admin/camera/live').expect(200)).body.open).toBe(true);
    }
    at(5 * 60_000);
    expect((await agent.get('/api/admin/camera/live').expect(200)).body.open).toBe(false);
    expect((await observe()).body.live).toBe(false);
  });

  it('closes a view whose page stopped asking', async () => {
    const { agent } = await admin();
    await agent.post('/api/admin/camera/live').set(H).expect(200);
    ctx.setNow(new Date(ctx.now().getTime() + 21_000).toISOString());
    expect((await observe()).body.live).toBe(false);
  });

  it('refuses what is not a JPEG frame', async () => {
    const { agent } = await admin();
    await agent.post('/api/admin/camera/live').set(H).expect(200);
    await request(app).post('/api/vision/live').set(V).set('Content-Type', LIVE).send({ ...(await frame()), jpeg: Buffer.from('<svg/>').toString('base64') }).expect(422);
    await request(app).post('/api/vision/live').set(V).set('Content-Type', LIVE).send({ ...(await frame()), detections: [{ box: [0, 0, 2, 1], score: 0.5, kind: null }] }).expect(422);
  });

  it('takes a full-size frame, over the general 200 kB JSON limit', async () => {
    const { agent } = await admin();
    await agent.post('/api/admin/camera/live').set(H).expect(200);
    const big = { ...(await frame()), jpeg: `/9j/${'A'.repeat(400_000)}` };
    await request(app).post('/api/vision/live').set(V).set('Content-Type', LIVE).send(big).expect(202);
    await request(app).post('/api/vision/observations').set(V).send(big).expect(413);   // the general limit still holds
  });
});

describe('status, feedback, analytics', () => {
  it('reports opening hours, next opening and feature flags', async () => {
    const r = await request(app).get('/api/status').expect(200);
    expect(r.body.open).toBe(true);
    expect(r.body.todayHours).toEqual({ opensAt: '11:30', closesAt: '17:00' });
    expect(r.body.features).toMatchObject({ loyalty: true, camera: false });
  });

  it('takes anonymous feedback and refuses an empty form', async () => {
    await request(app).post('/api/feedback').set(H).send({ foodRating: 4, appRating: 5, cameBecauseOfApp: true, source: 'app' }).expect(201);
    await request(app).post('/api/feedback').set(H).send({ source: 'kiosk' }).expect(422);
    await request(app).post('/api/feedback').set(H).send({ foodComment: 'Ciorba prea sărată', source: 'app' }).expect(201);
    expect((await ctx.db.query('SELECT food_comment FROM feedback WHERE food_comment IS NOT NULL')).rows).toEqual([{ food_comment: 'Ciorba prea sărată' }]);
  });

  it('counts events without any identifier or cookie', async () => {
    await request(app).post('/api/analytics/event').set('Content-Type', 'text/plain').send(JSON.stringify({ name: 'pageview' })).expect(204);
    await request(app).post('/api/analytics/event').send({ name: 'not_an_event' }).expect(204);
    const e = await ctx.db.query<{ name: string; count: number }>('SELECT name, count FROM analytics_events');
    expect(e.rows).toEqual([{ name: 'pageview', count: 1 }]);
    const v = await ctx.db.query('SELECT visitor FROM analytics_visitors');
    expect(v.rowCount).toBe(1);
  });

  it('keeps the dashboard to DCCAS and the developers', async () => {
    const { agent } = await signIn('ana.pop@s.unibuc.ro');
    await agent.get('/api/dashboard/summary').expect(403);
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('dccas@unibuc.ro', 'dccas_admin')");
    const d = await signIn('dccas@unibuc.ro');
    const s = await d.agent.get('/api/dashboard/summary').expect(200);
    expect(s.body.headline).toBeDefined();
    const csv = await d.agent.get('/api/dashboard/export/feedback.csv').expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
  });

  it('exports what people typed as text, never as a spreadsheet formula', async () => {
    const typed = ['=HYPERLINK("https://evil.example","Deschide")', '+1+cmd|\' /C calc\'!A0', '-2+3', '@SUM(A1:A9)', '\t=1+1', 'Mai multe feluri de post'];
    for (const [i, text] of typed.entries())
      await ctx.db.query("INSERT INTO feedback (source, food_rating, missing_feature, submitted_at) VALUES ('app', 4, $1, $2)", [text, new Date(ctx.now().getTime() - (10 - i) * 60_000)]);
    await ctx.db.query("INSERT INTO users (email, role) VALUES ('dccas@unibuc.ro', 'dccas_admin')");
    const d = await signIn('dccas@unibuc.ro');
    const day = '2026-10-13';
    const csv = (await d.agent.get(`/api/dashboard/export/feedback.csv?from=${day}&to=${day}`).expect(200)).text;
    const rows = csv.trim().split('\r\n').slice(1);
    const expected = ['"\'=HYPERLINK(""https://evil.example"",""Deschide"")"', '\'+1+cmd|\' /C calc\'!A0', '\'-2+3', '\'@SUM(A1:A9)', '\'\t=1+1', ',Mai multe feluri de post'];
    expect(rows).toHaveLength(expected.length);
    for (const [i, cell] of expected.entries()) expect(rows[i].endsWith(cell), rows[i]).toBe(true);
    expect(csvCell(-1.5)).toBe('-1.5');
    expect(csvCell('-12')).toBe('-12');
    expect(csvCell('\r=1')).toBe('"\'\r=1"');
  });
});

describe('account erasure (docs/10)', () => {
  it('releases the email and removes the ledger, keeping ratings detached', async () => {
    const { agent, me } = await signIn('ana.pop@s.unibuc.ro');
    const id = await dish('Papanași cu smântână', 'dessert', 1200);
    await agent.put(`/api/dishes/${id}/rating`).set(H).send({ stars: 5 }).expect(200);
    await agent.delete('/api/me').set(H).expect(204);
    const u = await ctx.db.query<{ email: string | null; deleted_at: Date | null }>('SELECT email, deleted_at FROM users WHERE id = $1', [me.id]);
    expect(u.rows[0].email).toBeNull();
    expect(u.rows[0].deleted_at).not.toBeNull();
    const rating = await request(app).get(`/api/dishes/${id}`).expect(200);
    expect(rating.body.rating).toEqual({ average: 5, count: 1 });
    await agent.get('/api/me').expect(401);
  });
});
