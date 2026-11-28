import multer from "multer";
import { AppError } from "../utils/errors";

export const csvUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
        const okName = file.originalname.toLowerCase().endsWith(".csv");
        const okType = ["text/csv", "application/vnd.ms-excel", "text/plain"].includes(file.mimetype);
        if(!okName || !okType){
            cb(new AppError(422, "INVALID_FILE", "Only .csv files are accepted"));
            return;
        }
        cb(null, true);
    },
}).single("file");

