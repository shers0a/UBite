# Caddy as the UB VM runs it: the official image, with Alpine's security fixes applied and the binary
# rebuilt from the same Caddy release with the newest Go and golang.org/x modules. Releases lag
# behind those: v2.11.9 shipped x/net v0.60.0, which Trivy flags (CVE-2026-78661, 10 Dec 2026).
# CI builds and signs it like the app (docs/24) and rebuilds it without cache every Monday.
FROM docker.io/library/caddy:2-alpine AS upstream
RUN caddy version | cut -d' ' -f1 > /caddy-version

FROM docker.io/library/golang:1-alpine AS build
WORKDIR /src
COPY --from=upstream /caddy-version /caddy-version
COPY main.go .
# The release the official image carries, its standard modules only (what xcaddy builds), then
# patch releases of every dependency and the newest golang.org/x modules (stable APIs by policy).
RUN go mod init ubite/caddy \
 && go get "github.com/caddyserver/caddy/v2@$(cat /caddy-version)" \
 && go mod tidy \
 && go get -u=patch ./... \
 && go get $(go list -m -f '{{if not .Main}}{{.Path}}{{end}}' all | grep '^golang.org/x/' | sed 's/$/@latest/') \
 && go get "github.com/caddyserver/caddy/v2@$(cat /caddy-version)" \
 && go mod tidy \
 && CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o /caddy . \
 && /caddy version

FROM docker.io/library/caddy:2-alpine
RUN apk upgrade --no-cache
# Runs as root, like the official image, so it binds 80 and 443 without file capabilities.
COPY --from=build /caddy /usr/bin/caddy
