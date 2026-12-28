import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

const ConfigSchema = Type.Object({
  MONGODB_URI: Type.String({ pattern: '^mongodb(\\+srv)?://.+' }),
  HOST: Type.String({ minLength: 1, default: '127.0.0.1' }),
  PORT: Type.Integer({ minimum: 0, maximum: 65535, default: 3000 }),
  LOG_LEVEL: Type.Enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
    default: 'info',
  }),
  LOG_PRETTY: Type.Boolean({ default: false }),
});

export type Config = Static<typeof ConfigSchema>;

/** Reads settings from environment variables and throws if any are unusable. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Keep only the settings above, and treat an empty value as not set.
  const known = Object.fromEntries(
    Object.keys(ConfigSchema.properties)
      .filter((key) => env[key])
      .map((key) => [key, env[key]]),
  );

  const candidate = Value.Convert(ConfigSchema, Value.Default(ConfigSchema, known));
  if (Value.Check(ConfigSchema, candidate)) return candidate;

  // Report names and reasons only: a connection string can contain a password.
  const problems = Object.entries(ConfigSchema.properties)
    .filter(([key, schema]) => !Value.Check(schema, (candidate as Record<string, unknown>)[key]))
    .map(([key]) => (key in known ? `${key} is not valid` : `${key} is required`));
  throw new Error(`Invalid configuration: ${problems.join(', ')}.`);
}
