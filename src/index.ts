import { defineExtension } from "@oh-my-tool/sdk";
import { query } from "./query";
import { schema } from "./schema";
import { explain } from "./explain";

export default defineExtension({
  handlers: {
    "mysql.query": query,
    "mysql.schema": schema,
    "mysql.explain": explain,
  },
});
