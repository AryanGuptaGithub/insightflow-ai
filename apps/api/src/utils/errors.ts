
export class AppError extends Error {
    constructor(
        public readonly statusCode: number,
        public readonly code: string,
        message: string,
    ){
        super(message);
        this.name = "AppError";
    }
}

export const notfound = (message = "Resource not found") => {
    new AppError(404, "NOT_FOUND", message);
}

export const forbidden = (message = "You do not have permission to access this resource") => {
    new AppError(403, "FORBIDDEN", message);
}

export const unauthorized = (message = "Authentication required") => {
    new AppError(401, "UNAUTHORIZED", message);
}