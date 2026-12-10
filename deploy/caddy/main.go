// The Caddy binary deploy/caddy/Dockerfile builds: Caddy's own command with its standard modules,
// as xcaddy builds it without plugins.
package main

import (
	caddycmd "github.com/caddyserver/caddy/v2/cmd"
	_ "github.com/caddyserver/caddy/v2/modules/standard"
)

func main() {
	caddycmd.Main()
}
