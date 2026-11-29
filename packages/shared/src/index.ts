

export * from "./auth";
export * from "./organisation";
export * from "./ingestion";

export interface ApiSuccess<T>{
    success: true;
    message: string;
    data: T;
    meta?: {
        page: number;
        limit: number;
        total: number;
    };
}

export interface ApiError{
    success: false;
    message: string;
    error: {
        code: string;
    };
}



export type ApiResponse<T> = ApiSuccess<T> | ApiError;
