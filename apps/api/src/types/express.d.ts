declare global {
    namespace Express {
        interface Request {
            userId?: string;
            organizationId?: string;
            memberRole?: |"OWNER" | "ADMIN" | "MEMBER" | "VIEWER" ;
        }
    }
}

export {};

