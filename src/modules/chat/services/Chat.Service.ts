import axios from "axios";
import { createLogger, serializeError } from "../../../shared/logger";

const log = createLogger("chatbot");

export class ChatService {
    static async sendMessage(message: string, userId: string, fullName: string, token?: string, sessionId?: string) {
        const n8nUrl = process.env.N8N_URL;
        
        if (!n8nUrl) {
            throw new Error("N8N_URL is not configured in the environment.");
        }

        try {
            const response = await axios.post(n8nUrl, {
                chatInput: message,
                userId: userId,
                userFullName: fullName,
                accessToken: token, // Pass token to n8n
                sessionId: sessionId, // Pass session ID to n8n
                timestamp: new Date().toISOString()
            }, { timeout: 30000 });

            return response.data;
        } catch (error: any) {
            log.error({ userId, err: serializeError(error) }, "Error calling n8n");
            throw new Error("Không thể kết nối với Chatbot. Vui lòng thử lại sau.");
        }
    }
}
