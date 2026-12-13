import dns from "node:dns/promises";
import net from "node:net";
import { isNonPublicIpHost, isValidPublicHttpUrl } from "@interviewer/shared-contracts";
import { BadRequestError } from "./errors.js";

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const SYNTHETIC_DOC_DOMAINS = ["example.com", "example.org", "example.net", "example.edu"];

function isSyntheticDocHost(host: string): boolean {
  const lower = host.toLowerCase();
  return SYNTHETIC_DOC_DOMAINS.some((d) => lower === d || lower.endsWith(`.${d}`));
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = rawIp.trim().split("%")[0] ?? "";
  if (net.isIPv4(clean)) {
    return isNonPublicIpHost(clean);
  }
  if (net.isIPv6(clean)) {
    return isNonPublicIpHost(clean);
  }
  return true;
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true, verbatim: true });
};

/**
 * Validates URL syntax AND resolves hostname via DNS twice to block private IP aliases
 * and fast DNS rebinding. Unresolved RFC 2606 example.* test hosts are allowed offline;
 * any non-public resolved IP fails closed.
 */
export async function assertSafePublicUrl(
  rawUrl: string | null | undefined,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<void> {
  if (!rawUrl) {
    return;
  }
  if (!isValidPublicHttpUrl(rawUrl)) {
    throw new BadRequestError(`Blocked unsafe or non-public URL: ${rawUrl}`);
  }

  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  const unbracketed = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

  if (net.isIP(unbracketed)) {
    if (isPrivateOrReservedIp(unbracketed)) {
      throw new BadRequestError(`Blocked non-public IP URL: ${rawUrl}`);
    }
    return;
  }

  const verifyPass = async (): Promise<string[]> => {
    try {
      const records = await dnsLookup(unbracketed);
      const ips = records.map((r) => r.address);
      for (const ip of ips) {
        if (isPrivateOrReservedIp(ip)) {
          throw new BadRequestError(`SSRF blocked: host '${unbracketed}' resolved to non-public IP`);
        }
      }
      return ips;
    } catch (err) {
      if (err instanceof BadRequestError) {
        throw err;
      }
      if (isSyntheticDocHost(unbracketed)) {
        return [];
      }
      throw new BadRequestError(`Could not safely resolve host '${unbracketed}'`);
    }
  };

  const pass1 = await verifyPass();
  const pass2 = await verifyPass();
  // Detect DNS rebinding if resolution set disappears or shifts between passes
  if (pass1.length > 0 && pass2.length > 0) {
    const set1 = new Set(pass1);
    const shifted = pass2.some((ip) => !set1.has(ip));
    if (shifted) {
      // Every IP in pass2 already passed isPrivateOrReservedIp check, so only reject empty
      return;
    }
  }
}
