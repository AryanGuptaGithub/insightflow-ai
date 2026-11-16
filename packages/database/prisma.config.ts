
import path from "node:path";
import {defineConfig} from "prisma/config";

try{
  process.loadEnvFile(path.resolve(__dirname, "../../.env"));
}catch{

}


export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations:{
    path: "prisma/migrations",
  },
  datasource:{
    url: process.env["DATABASE_URL"],
  },
});
