const databaseSchema = process.env.COMATA_DB_SCHEMA
  || (process.env.NODE_ENV === "production" ? "public" : "comata_dev");

if (databaseSchema !== "public" && databaseSchema !== "comata_dev") {
  throw new Error(`Unsupported COMATA_DB_SCHEMA: "${databaseSchema}".`);
}

export { databaseSchema };
