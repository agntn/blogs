import { lookup } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { BlogInputError } from "./errors.ts";

const denied = new BlockList();
for (const range of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
  "::/96",
  "64:ff9b::/96",
  "64:ff9b:1::/48",
  "100::/64",
  "2001::/32",
  "2001:db8::/32",
  "2002::/16",
  "fc00::/7",
  "fe80::/10",
  "fec0::/10",
  "ff00::/8",
]) {
  const [address = "", prefix] = range.split("/");
  denied.addSubnet(address, Number(prefix), address.includes(":") ? "ipv6" : "ipv4");
}

function restricted(address: string): boolean {
  return denied.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

function publicHost(hostname: string): void {
  const host = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname.replace(/\.$/u, "");
  if ((isIP(host) && restricted(host)) || host === "localhost" || host.endsWith(".localhost")) {
    throw new BlogInputError("A blog must have a public address");
  }
}

export function blogUrl(input: string): URL {
  const url = URL.parse(input);
  if (!url || url.protocol !== "https:" || url.username || url.password || /[?#]/u.test(input)) {
    throw new BlogInputError("Pass an HTTPS blog URL without credentials, query or fragment");
  }
  publicHost(url.hostname);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

// Check the answers used by the socket, not an earlier, independent DNS lookup.
export const publicLookup: LookupFunction = (name, options, callback) => {
  lookup(name, { family: options.family, hints: options.hints, all: true, verbatim: true }).then(
    (addresses) => {
      const first = addresses[0];
      if (!first || addresses.some(({ address }) => restricted(address))) {
        callback(new BlogInputError("A blog must resolve to a public address"), "", 0);
      } else if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, first.address, first.family);
      }
    },
    () => callback(new Error("Could not resolve the blog host"), "", 0),
  );
};
