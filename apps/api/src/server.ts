import {app} from "./app";
import {env} from "./config/env";
import {logger} from "./config/logger";

app.listen(env.PORT, () => {
    logger.info({port: env.PORT, nodeEnv: env.NODE_ENV }, "API listening");
});

