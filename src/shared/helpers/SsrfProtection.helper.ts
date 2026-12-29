import { URL } from "url";
import dns from "dns/promises";
import net from "net";
import http from "http";
import https from "https";
import axios from "axios";

/**
 * Kiểm tra xem một địa chỉ IPv4 có thuộc dải Private, Loopback, hoặc Cloud Metadata không
 */
function isPrivateOrReservedIPv4(ip: string): boolean {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) {
        return true;
    }

    const [b0, b1] = parts;

    // 0.0.0.0/8 (Mạng hiện tại)
    if (b0 === 0) return true;
    // 127.0.0.0/8 (Loopback)
    if (b0 === 127) return true;
    // 10.0.0.0/8 (Private A)
    if (b0 === 10) return true;
    // 172.16.0.0/12 (Private B: 172.16.0.0 – 172.31.255.255)
    if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
    // 192.168.0.0/16 (Private C)
    if (b0 === 192 && b1 === 168) return true;
    // 169.254.0.0/16 (Link-local / Cloud Metadata như AWS, GCP, Azure, DigitalOcean)
    if (b0 === 169 && b1 === 254) return true;
    // 100.64.0.0/10 (Carrier Grade NAT)
    if (b0 === 100 && b1 >= 64 && b1 <= 127) return true;
    // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved)
    if (b0 >= 224) return true;

    return false;
}

/**
 * Kiểm tra xem một địa chỉ IPv6 có thuộc dải Private, Loopback, NAT64, 6to4, hoặc IPv4-mapped nội bộ không
 */
function isPrivateOrReservedIPv6(ip: string): boolean {
    const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
    // Loopback & Unspecified
    if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
    if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0") return true;
    // Unique Local Address (fc00::/7)
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    // Link-local Address (fe80::/10)
    if (normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) return true;
    // Multicast (ff00::/8)
    if (normalized.startsWith("ff")) return true;
    // NAT64 (64:ff9b::/96), 6to4 (2002::/16), Teredo (2001:0::/32)
    if (normalized.startsWith("64:ff9b:") || normalized.startsWith("2002:") || normalized.startsWith("2001:0:") || normalized.startsWith("2001:0000:")) return true;
    // IPv4-mapped IPv6 (dotted ::ffff:127.0.0.1 or hex ::ffff:7f00:1 / 0:0:0:0:0:ffff:7f00:1)
    const mappedMatch = normalized.match(/^(?:::(?:ffff:)?|0:0:0:0:0:ffff:)(.+)$/);
    if (mappedMatch) {
        const rest = mappedMatch[1];
        if (net.isIPv4(rest)) {
            return isPrivateOrReservedIPv4(rest);
        }
        const hexParts = rest.split(":");
        if (hexParts.length === 2 && hexParts.every(p => /^[0-9a-f]{1,4}$/.test(p))) {
            const hi = parseInt(hexParts[0], 16);
            const lo = parseInt(hexParts[1], 16);
            const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
            return isPrivateOrReservedIPv4(v4);
        }
    }

    return false;
}

const BLOCKED_HOSTNAMES = new Set([
    "localhost",
    "127.0.0.1",
    "::1",
    "0.0.0.0",
    "169.254.169.254",
    "metadata.google.internal",
    "instance-data"
]);

export type ResolvedSafeUrl = {
    url: URL;
    address: string;
    family: 4 | 6;
};

/**
 * Xác thực và phân giải URL an toàn, trả về IP đã ghim để chống DNS Rebinding (SSRF)
 */
export async function resolveAndValidateSafeUrl(rawUrl: string): Promise<ResolvedSafeUrl> {
    if (!rawUrl || typeof rawUrl !== "string") {
        throw new Error("Đường dẫn tải file không được để trống");
    }

    let parsed: URL;
    try {
        parsed = new URL(rawUrl.trim());
    } catch {
        throw new Error("Định dạng URL không hợp lệ");
    }

    // 1. Chỉ chấp nhận HTTP/HTTPS
    if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Error("Giao thức không an toàn. Chỉ chấp nhận HTTP hoặc HTTPS");
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

    // 2. Kiểm tra danh sách hostname cấm
    if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
        throw new Error("Địa chỉ máy chủ nội bộ bị cấm truy cập (SSRF)");
    }

    // 3. Nếu hostname là địa chỉ IP trực tiếp
    if (net.isIPv4(hostname)) {
        if (isPrivateOrReservedIPv4(hostname)) {
            throw new Error("Truy cập dải địa chỉ IP nội bộ bị từ chối (SSRF)");
        }
        return { url: parsed, address: hostname, family: 4 };
    }

    if (net.isIPv6(hostname)) {
        if (isPrivateOrReservedIPv6(hostname)) {
            throw new Error("Truy cập dải địa chỉ IPv6 nội bộ bị từ chối (SSRF)");
        }
        return { url: parsed, address: hostname, family: 6 };
    }

    // 4. Phân giải DNS kiểm tra toàn bộ IP trả về và chọn IP an toàn để ghim
    try {
        const resolved = await dns.lookup(hostname, { all: true });
        if (!resolved.length) {
            throw new Error("Không tìm thấy địa chỉ IP cho tên miền");
        }
        for (const item of resolved) {
            if (item.family === 4 && isPrivateOrReservedIPv4(item.address)) {
                throw new Error("Tên miền phân giải về địa chỉ IP nội bộ bị cấm (SSRF)");
            }
            if (item.family === 6 && isPrivateOrReservedIPv6(item.address)) {
                throw new Error("Tên miền phân giải về địa chỉ IPv6 nội bộ bị cấm (SSRF)");
            }
        }
        const preferred = resolved.find(r => r.family === 4) || resolved[0];
        return { url: parsed, address: preferred.address, family: preferred.family as 4 | 6 };
    } catch (dnsError: any) {
        if (dnsError.message?.includes("SSRF")) {
            throw dnsError;
        }
        throw new Error(`Không thể phân giải tên miền: ${dnsError.message}`);
    }
}

/**
 * Xác thực URL tải file an toàn, ngăn chặn tấn công SSRF (Server-Side Request Forgery)
 */
export async function validateSafeUrl(rawUrl: string): Promise<URL> {
    const { url } = await resolveAndValidateSafeUrl(rawUrl);
    return url;
}

export type SafeFetchOptions = {
    maxBytes?: number;
    timeoutMs?: number;
    maxRedirects?: number;
    headers?: Record<string, string>;
};

/**
 * Tải file từ URL từ xa an toàn: kiểm tra SSRF ở mỗi hop redirect và ghim IP chống DNS Rebinding.
 */
export async function safeFetchRemoteBuffer(
    rawUrl: string,
    options: SafeFetchOptions = {}
): Promise<{ buffer: Buffer; contentType: string; finalUrl: string }> {
    const maxBytes = options.maxBytes ?? 30 * 1024 * 1024;
    const timeoutMs = options.timeoutMs ?? 30 * 1000;
    const maxRedirects = options.maxRedirects ?? 3;
    const headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        ...(options.headers || {}),
    };

    let currentUrl = rawUrl;
    for (let hop = 0; hop <= maxRedirects; hop++) {
        const { url, address, family } = await resolveAndValidateSafeUrl(currentUrl);
        const pinnedLookup = (_host: string, _opts: any, cb: any) => {
            if (typeof _opts === "function") {
                return _opts(null, address, family);
            }
            if (_opts && _opts.all) {
                return cb(null, [{ address, family }]);
            }
            return cb(null, address, family);
        };

        const httpAgent = new http.Agent({ lookup: pinnedLookup });
        const httpsAgent = new https.Agent({ lookup: pinnedLookup, servername: url.hostname });

        try {
            const res = await axios.get(url.toString(), {
                responseType: "arraybuffer",
                maxContentLength: maxBytes,
                maxBodyLength: maxBytes,
                maxRedirects: 0,
                timeout: timeoutMs,
                headers,
                httpAgent,
                httpsAgent,
                validateStatus: (status) => status >= 200 && status < 400,
            });

            if (res.status >= 300 && res.status < 400) {
                const location = res.headers?.location;
                if (!location) {
                    throw new Error("Phản hồi chuyển hướng không có tiêu đề Location");
                }
                if (hop === maxRedirects) {
                    throw new Error("Quá nhiều lần chuyển hướng khi tải file (SSRF)");
                }
                currentUrl = new URL(location, url).toString();
                continue;
            }

            return {
                buffer: Buffer.from(res.data),
                contentType: String(res.headers?.["content-type"] || ""),
                finalUrl: url.toString(),
            };
        } finally {
            httpAgent.destroy();
            httpsAgent.destroy();
        }
    }

    throw new Error("Quá nhiều lần chuyển hướng khi tải file (SSRF)");
}
