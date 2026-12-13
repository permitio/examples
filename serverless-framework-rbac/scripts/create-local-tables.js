// Creates serverless.yml's DynamoDB tables in DynamoDB Local, which has no CloudFormation. It reads
// them from `serverless print`, so serverless.yml stays the only definition. Tables that exist are
// left alone, so it is safe to run again.
//
//   DYNAMODB_ENDPOINT=http://localhost:8001 node scripts/create-local-tables.js
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  CreateTableCommand,
  DynamoDBClient,
  ListTablesCommand,
  ResourceInUseException,
} from '@aws-sdk/client-dynamodb';
import { requireEnv } from '#src/lib/config';

/** @typedef {import('@aws-sdk/client-dynamodb').CreateTableCommandInput} TableInput */

/**
 * The CreateTable inputs for the `AWS::DynamoDB::Table` resources of a printed serverless.yml.
 *
 * @param {unknown} printed the output of `serverless print --format json`
 * @returns {TableInput[]}
 */
export function tablesFrom(printed) {
  const resources = /** @type {{ resources?: { Resources?: Record<string, unknown> } }} */ (printed)
    .resources?.Resources;
  /** @type {TableInput[]} */
  const tables = [];
  for (const resource of Object.values(resources ?? {})) {
    const { Type, Properties } = /** @type {{ Type?: string; Properties?: TableInput }} */ (
      resource
    );
    if (Type !== 'AWS::DynamoDB::Table' || Properties === undefined) continue;
    const { TableName, AttributeDefinitions, KeySchema, GlobalSecondaryIndexes, BillingMode } =
      Properties;
    tables.push({
      TableName,
      AttributeDefinitions,
      KeySchema,
      BillingMode,
      ...(GlobalSecondaryIndexes ? { GlobalSecondaryIndexes } : {}),
    });
  }
  return tables;
}

if (import.meta.main) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const endpoint = requireEnv('DYNAMODB_ENDPOINT');
  const printed = JSON.parse(
    execFileSync('node_modules/.bin/serverless', ['print', '--format', 'json'], {
      encoding: 'utf8',
    }),
  );
  const client = new DynamoDBClient({
    endpoint,
    region: process.env['AWS_REGION'] ?? 'us-east-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });

  for (let attempt = 1; ; attempt++) {
    try {
      await client.send(new ListTablesCommand({}));
      break;
    } catch (error) {
      if (attempt === 30)
        throw new Error(`DynamoDB Local at ${endpoint} isn't answering`, { cause: error });
      await sleep(1000);
    }
  }

  for (const table of tablesFrom(printed)) {
    try {
      await client.send(new CreateTableCommand(table));
      console.log(`created table ${table.TableName}`);
    } catch (error) {
      if (!(error instanceof ResourceInUseException)) throw error;
      console.log(`kept table ${table.TableName}`);
    }
  }
}
