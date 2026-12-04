import { defineExtension } from "@oh-my-tool/sdk";
import { query } from "./query";
import { schema } from "./schema";
import { explain } from "./explain";
import { instances } from "./instances";
import { ping } from "./ping";
import { execute } from "./write";

export default defineExtension({
  handlers: {
    "mysql.query": query,
    "mysql.execute": execute,
    "mysql.schema": schema,
    "mysql.explain": explain,
    "mysql.instances": instances,
    "mysql.ping": ping,
  },
});
