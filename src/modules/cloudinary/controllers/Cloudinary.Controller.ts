import { Request, Response } from "express";
import cloudinary from "../../../shared/config/cloudinary";
import { getCloudinaryFolder } from "../../../shared/helpers/CloudinaryFolder.Helper";
import { createLogger, serializeError } from "../../../shared/logger";

const log = createLogger("cloudinary");

export class CloudinaryController {
    /**
     * Get signature for direct client-side upload
     * This is the secure way to upload from browser directly to Cloudinary
     */
    getSignature = async (req: Request, res: Response) => {
        try {
            const folder = getCloudinaryFolder(req.query.folder as string | undefined);
            const timestamp = Math.round(new Date().getTime() / 1000);

            // Use process.env directly
            const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
            const apiKey = process.env.CLOUDINARY_API_KEY;
            const apiSecret = process.env.CLOUDINARY_API_SECRET;

            // Log status for server-side debugging
            // console.log(`[Cloudinary DEBUG] cloudName: ${cloudName}, apiKey: ${apiKey ? 'exists' : 'missing'}, apiSecret: ${apiSecret ? 'exists' : 'missing'}`);

            if (!cloudName || cloudName === 'undefined' || !apiKey || apiKey === 'undefined' || !apiSecret) {
                log.error({
                    hasCloudName: Boolean(cloudName && cloudName !== 'undefined'),
                    hasApiKey: Boolean(apiKey && apiKey !== 'undefined'),
                    hasApiSecret: Boolean(apiSecret),
                }, "Missing or invalid Cloudinary env keys");
                return res.status(500).json({
                    message: "Cấu hình Cloudinary trên server không hợp lệ (undefined hoặc thiếu keys).",
                });
            }

            const useFilename = req.query.use_filename === 'true';

            const paramsToSign: Record<string, any> = {
                timestamp: timestamp,
                folder: folder,
            };

            if (useFilename) {
                paramsToSign.use_filename = true;
            }

            const signature = cloudinary.utils.api_sign_request(
                paramsToSign,
                apiSecret
            );

            res.status(200).json({
                signature,
                timestamp,
                cloud_name: cloudName,
                api_key: apiKey,
                folder: folder,
                use_filename: useFilename ? true : undefined
            });
        } catch (error: any) {
            log.error({ err: serializeError(error) }, "Error generating signature");
            res.status(500).json({ message: error.message });
        }
    }
}
