import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "../config/env";


const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: Boolean(env.S3_ENDPOINT), // MinIO needs path-style URLs
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
});


export const storage = {
    async put(key: string, body: Buffer, contentType: string): Promise<void> {
        await client.send(
            new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: body, ContentType: contentType }),
        );
    },

    async getText(key: string): Promise<string>{
        const res = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key}));
        return (await res.Body!.transformToString("utf-8"));
    },
};
