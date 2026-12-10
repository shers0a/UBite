# PostgreSQL as the UB VM runs it: the official image, with Alpine's security fixes applied. The
# major version stays 17, which is what the data volume holds; a new major needs pg_upgrade, never just
# a new tag. CI builds and signs it like the app (docs/24) and rebuilds it without cache every Monday.
FROM docker.io/library/postgres:17-alpine
# The entrypoint drops root with gosu, a Go binary built with an old Go (26 Go findings in Trivy on
# 10 Dec 2026). Alpine's su-exec takes the same arguments (`gosu postgres <cmd>`) and is plain C.
# gosu is deleted, not overwritten: scanners still see a binary that a later layer only shadows. The
# new name sits in /usr/local/sbin, ahead of /usr/local/bin in PATH.
RUN apk upgrade --no-cache \
 && apk add --no-cache su-exec \
 && rm /usr/local/bin/gosu \
 && mkdir -p /usr/local/sbin && ln -s /sbin/su-exec /usr/local/sbin/gosu \
 && [ "$(command -v gosu)" = /usr/local/sbin/gosu ] \
 && gosu nobody true
