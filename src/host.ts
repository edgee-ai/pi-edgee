import { cliContext } from "./cli-context.ts";

/**
 * True when `edgee launch omp` or `edgee relay omp` loaded this package. omp is a pi
 * fork with its own session events and titles, handled separately where they differ.
 */
export function ompCompanion(): boolean {
	return cliContext()?.agent === "omp";
}

/** Hosts `edgee relay` forwards through Edgee, or undefined outside the relay. */
export function relayHosts(): readonly string[] | undefined {
	return cliContext()?.relayHosts;
}

/**
 * The CLI owns model routing (omp's models.yml, or the relay's proxy in front of the
 * agent's own providers), so this package registers no provider and no `/login`:
 * it only adds the statusline, session metadata and `/edgee`.
 */
export function companion(): boolean {
	return ompCompanion() || relayHosts() !== undefined;
}

/** True when `baseUrl`'s host is, or is a subdomain of, a relayed host. */
export function isRelayed(baseUrl: string | undefined, hosts: readonly string[]): boolean {
	let host: string;
	try {
		host = new URL(baseUrl ?? "").hostname.toLowerCase();
	} catch {
		return false;
	}
	return hosts.some((relayed) => host === relayed || host.endsWith(`.${relayed}`));
}

/** The CLI command that started this run, for messages and `/edgee status`. */
export function cliCommand(): string {
	return `edgee ${relayHosts() ? "relay" : "launch"} ${ompCompanion() ? "omp" : "pi"}`;
}
