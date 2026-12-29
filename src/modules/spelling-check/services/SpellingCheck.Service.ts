import axios from "axios";
import { assertAiServiceUrl, AI_SERVICE_MAX_FETCH_BYTES as MAX_FETCH_BYTES, AI_SERVICE_REQUEST_TIMEOUT_MS as REQUEST_TIMEOUT_MS } from "../../../shared/config/aiService";
import { safeFetchRemoteBuffer } from "../../../shared/helpers/SsrfProtection.helper";

export async function fetchRemoteFile(fileUrl: string): Promise<Buffer> {
    let fetched;
    try {
        fetched = await safeFetchRemoteBuffer(fileUrl, {
            maxBytes: MAX_FETCH_BYTES,
            timeoutMs: REQUEST_TIMEOUT_MS,
            maxRedirects: 3,
        });
    } catch (e: any) {
        if (e.message?.includes("SSRF") || e.message?.includes("nội bộ") || e.message?.includes("an toàn") || e.message?.includes("chuyển hướng")) {
            throw Object.assign(new Error(e.message), { statusCode: 400 });
        }
        throw Object.assign(new Error("Không thể tải file từ link, vui lòng kiểm tra lại đường dẫn hoặc quyền chia sẻ"), { statusCode: 400 });
    }

    if (fetched.contentType.includes("text/html")) {
        throw Object.assign(
            new Error("Không thể tải file từ link. Với Google Sheets, hãy bật chia sẻ 'Bất kỳ ai có đường liên kết' rồi thử lại"),
            { statusCode: 400 }
        );
    }

    return fetched.buffer;
}

export class SpellingCheckService {
    async listSheets(fileBuffer: Buffer, fileName: string) {
        const formData = new FormData();
        formData.append("file", new Blob([new Uint8Array(fileBuffer)]), fileName);
        const res = await axios.post(`${assertAiServiceUrl()}/check/sheets`, formData, {
            timeout: REQUEST_TIMEOUT_MS,
            maxBodyLength: MAX_FETCH_BYTES,
            maxContentLength: MAX_FETCH_BYTES,
        });
        return res.data;
    }

    async listSheetsFromUrl(fileUrl: string, fileName: string) {
        const buffer = await fetchRemoteFile(fileUrl);
        return this.listSheets(buffer, fileName);
    }

    async start(fileBuffer: Buffer, fileName: string, lang: string, sheetNames?: string, whitelist?: string, scenarioIds?: string, regions?: string) {
        const formData = new FormData();
        formData.append("file", new Blob([new Uint8Array(fileBuffer)]), fileName);
        formData.append("lang", lang || "both");
        if (sheetNames) formData.append("sheet_names", sheetNames);
        if (whitelist) formData.append("whitelist", whitelist);
        if (scenarioIds !== undefined) {
            formData.append("scenario_scope", "explicit");
            if (scenarioIds) formData.append("scenario_ids", scenarioIds);
        }
        if (regions) formData.append("regions", regions);

        const res = await axios.post(`${assertAiServiceUrl()}/check/start`, formData, {
            timeout: REQUEST_TIMEOUT_MS,
            maxBodyLength: MAX_FETCH_BYTES,
            maxContentLength: MAX_FETCH_BYTES,
        });
        return res.data;
    }

    async startFromUrl(fileUrl: string, fileName: string, lang: string, sheetNames?: string, whitelist?: string, scenarioIds?: string, regions?: string) {
        const buffer = await fetchRemoteFile(fileUrl);
        return this.start(buffer, fileName, lang, sheetNames, whitelist, scenarioIds, regions);
    }

    private assertSafeJobId(jobId: string): string {
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) {
            throw Object.assign(new Error("Mã jobId không hợp lệ"), { statusCode: 400 });
        }
        return encodeURIComponent(jobId);
    }

    async getStatus(jobId: string) {
        const safeId = this.assertSafeJobId(jobId);
        try {
            const res = await axios.get(`${assertAiServiceUrl()}/check/${safeId}`, { timeout: 10000 });
            return res.data;
        } catch (e: any) {
            if (e.response?.status === 404) {
                throw Object.assign(new Error("Không tìm thấy tác vụ kiểm tra chính tả"), { statusCode: 404 });
            }
            throw e;
        }
    }

    async getPdfStream(jobId: string) {
        const safeId = this.assertSafeJobId(jobId);
        const res = await axios.get(`${assertAiServiceUrl()}/check/${safeId}/pdf`, {
            responseType: "stream",
            timeout: REQUEST_TIMEOUT_MS,
        });
        return res.data;
    }

    async delete(jobId: string) {
        const safeId = this.assertSafeJobId(jobId);
        try {
            const res = await axios.delete(`${assertAiServiceUrl()}/check/${safeId}`, { timeout: 10000 });
            return res.data;
        } catch (e: any) {
            if (e.response?.status === 404) return { deleted: jobId };
            throw e;
        }
    }
}
