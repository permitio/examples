// The DynamoDB tables from serverless.yml. Users live in USERS_TABLE, keyed by email. Folders and
// documents share FOLDER_DOCUMENTS_TABLE: a folder is PK `FOLDER#<id>`, SK `FOLDER`; a document in
// a folder is PK `FOLDER#<folder id>`, SK `DOCUMENT#<id>`, and a document outside any folder is PK
// `DOCUMENT#<id>`, SK `METADATA`. The DocumentIndex on SK finds a document in a folder by its ID.
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { requireEnv } from '#src/lib/config';

/**
 * @typedef {object} User
 * @property {string} email
 * @property {string} password the bcrypt hash
 * @property {string} department
 * @property {string} classification
 * @property {string} createdAt
 */

/**
 * @typedef {object} Folder
 * @property {string} PK
 * @property {string} SK
 * @property {string} id
 * @property {string} name
 * @property {string} ownerId
 * @property {string} createdAt
 */

/**
 * @typedef {object} Document
 * @property {string} PK
 * @property {string} SK
 * @property {string} id
 * @property {string} name
 * @property {string} department
 * @property {string | null} folderId
 * @property {string} ownerId
 * @property {string} createdAt
 */

function createClient() {
  const endpoint = process.env['DYNAMODB_ENDPOINT'];
  if (endpoint === undefined || endpoint === '')
    return DynamoDBDocumentClient.from(new DynamoDBClient());
  // DynamoDB Local takes any credentials. Fixed ones keep real AWS credentials out of local runs.
  return DynamoDBDocumentClient.from(
    new DynamoDBClient({
      endpoint,
      region: process.env['AWS_REGION'] ?? 'us-east-1',
      credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
    }),
  );
}

const client = createClient();
const USERS_TABLE = requireEnv('USERS_TABLE');
const FOLDER_DOCUMENTS_TABLE = requireEnv('FOLDER_DOCUMENTS_TABLE');

/**
 * Stores a new user. Returns false, and changes nothing, when the email is already registered.
 *
 * @param {User} user
 * @returns {Promise<boolean>}
 */
export async function createUser(user) {
  try {
    await client.send(
      new PutCommand({
        TableName: USERS_TABLE,
        Item: user,
        ConditionExpression: 'attribute_not_exists(email)',
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

/**
 * @param {string} email
 * @returns {Promise<void>}
 */
export async function deleteUser(email) {
  await client.send(new DeleteCommand({ TableName: USERS_TABLE, Key: { email } }));
}

/**
 * @param {string} email
 * @returns {Promise<User | undefined>}
 */
export async function getUser(email) {
  const { Item } = await client.send(new GetCommand({ TableName: USERS_TABLE, Key: { email } }));
  return /** @type {User | undefined} */ (Item);
}

/**
 * @param {Folder | Document} item
 * @returns {Promise<void>}
 */
export async function putItem(item) {
  await client.send(new PutCommand({ TableName: FOLDER_DOCUMENTS_TABLE, Item: item }));
}

/**
 * @param {string} id
 * @returns {Promise<Folder | undefined>}
 */
export async function getFolder(id) {
  const { Item } = await client.send(
    new GetCommand({
      TableName: FOLDER_DOCUMENTS_TABLE,
      Key: { PK: `FOLDER#${id}`, SK: 'FOLDER' },
    }),
  );
  return /** @type {Folder | undefined} */ (Item);
}

/**
 * A document by its ID, whether or not it is in a folder.
 *
 * @param {string} id
 * @returns {Promise<Document | undefined>}
 */
export async function getDocument(id) {
  const { Item } = await client.send(
    new GetCommand({
      TableName: FOLDER_DOCUMENTS_TABLE,
      Key: { PK: `DOCUMENT#${id}`, SK: 'METADATA' },
    }),
  );
  if (Item !== undefined) return /** @type {Document} */ (Item);
  const { Items } = await client.send(
    new QueryCommand({
      TableName: FOLDER_DOCUMENTS_TABLE,
      IndexName: 'DocumentIndex',
      KeyConditionExpression: 'SK = :sk',
      ExpressionAttributeValues: { ':sk': `DOCUMENT#${id}` },
    }),
  );
  return /** @type {Document | undefined} */ (Items?.[0]);
}
