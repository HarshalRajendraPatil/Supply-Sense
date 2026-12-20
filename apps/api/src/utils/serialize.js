/**
 * Converts a Mongoose document or lean object into a plain JSON-safe object
 * with a string `id` field (without mutating the input).
 * @param {object|null|undefined} doc
 * @returns {object|null}
 */
export function toPublicDoc(doc) {
  if (!doc) return null;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  if (plain._id !== undefined) {
    plain.id = String(plain._id);
  }
  return plain;
}

/**
 * Converts an array of Mongoose documents or lean objects using `toPublicDoc`.
 * @param {Array<object>} docs
 * @returns {Array<object>}
 */
export function toPublicList(docs = []) {
  return docs.map(toPublicDoc);
}

/**
 * Normalizes a populated Mongoose reference field into `{ id, ...fields }` or `null`.
 * Handles both populated objects and unpopulated ObjectIds safely.
 * @param {unknown} ref
 * @param {string[]} [fields]
 * @returns {object|null}
 */
export function formatPopulatedRef(ref, fields = null) {
  if (!ref || typeof ref !== 'object' || !('_id' in ref)) return null;
  const plain = toPublicDoc(ref);
  if (!fields) return plain;
  const picked = { id: plain.id };
  for (const field of fields) {
    if (plain[field] !== undefined) picked[field] = plain[field];
  }
  return picked;
}

/**
 * Formats an authenticated user object for public API responses (never includes passwordHash).
 * @param {object} user
 */
export function toPublicUser(user) {
  return {
    id: String(user._id ?? user.id),
    name: user.name,
    email: user.email,
    notificationPreferences: user.notificationPreferences,
  };
}

/**
 * Formats an organization object for public API responses.
 * @param {object} org
 */
export function toPublicOrganization(org) {
  return {
    id: String(org._id ?? org.id),
    name: org.name,
    defaultCurrency: org.defaultCurrency,
    timezone: org.timezone,
    settings: org.settings,
    isDemoSynthetic: Boolean(org.isDemoSynthetic),
  };
}
