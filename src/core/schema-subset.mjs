// SPDX-License-Identifier: Apache-2.0
// Bounded JSON Schema draft-2020-12 subset evaluator shared by tests and by
// explicit runtime consumers. Zero external dependencies and no I/O: importing
// this module never touches the filesystem or schemas/. It supports exactly
// the keywords listed below and throws on any other keyword so a schema that
// outgrows the subset fails loudly instead of passing vacuously.
export const IGNORED_KEYWORDS = Object.freeze(new Set([
  '$schema', '$id', '$defs', 'title', 'description',
]));

export const SUPPORTED_KEYWORDS = Object.freeze(new Set([
  'type', 'const', 'enum', 'required', 'properties', 'additionalProperties',
  'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems',
  'maxItems', 'uniqueItems', 'items', 'prefixItems', 'oneOf', 'anyOf', 'allOf',
  'if', 'then', 'else', '$ref', 'format',
  ...IGNORED_KEYWORDS,
]));

export function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null
      || typeof b !== 'object' || b === null
      || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

function isCanonicalTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function typeOk(type, value) {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number';
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: throw new Error(`unsupported type '${type}'`);
  }
}

// Returns a list of human-readable violations; an empty list means
// conformance. Unsupported keywords throw.
export function errorsFor(schema, value, defs, at = '$') {
  const errors = [];
  const fail = (message) => errors.push(`${at}: ${message}`);
  const nested = (sub, subValue, subAt) =>
    errors.push(...errorsFor(sub, subValue, defs, subAt));
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) {
      throw new Error(`unsupported schema keyword '${key}' at ${at}`);
    }
  }
  if (schema.$ref !== undefined) {
    const name = schema.$ref.startsWith('#/$defs/')
      ? schema.$ref.slice('#/$defs/'.length) : null;
    if (name === null || !Object.hasOwn(defs, name)) {
      throw new Error(`unsupported $ref '${schema.$ref}' at ${at}`);
    }
    nested(defs[name], value, at);
  }
  if (schema.const !== undefined && !deepEqual(value, schema.const)) {
    fail(`must equal constant ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum !== undefined
      && !schema.enum.some((option) => deepEqual(option, value))) {
    fail(`must be one of ${JSON.stringify(schema.enum)}`);
  }
  if (schema.type !== undefined && !typeOk(schema.type, value)) {
    fail(`must be of type '${schema.type}'`);
    return errors; // keyword families below assume the type held
  }
  if (schema.format === 'date-time' && !isCanonicalTime(value)) {
    fail('must be a canonical ISO date-time');
  }
  if (typeof value === 'string') {
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      fail(`must match pattern ${schema.pattern}`);
    }
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      fail(`must have length >= ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      fail(`must have length <= ${schema.maxLength}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      fail(`must be >= ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      fail(`must be <= ${schema.maximum}`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      fail(`must have >= ${schema.minItems} items`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      fail(`must have <= ${schema.maxItems} items`);
    }
    if (schema.uniqueItems === true
        && new Set(value.map((item) => JSON.stringify(item))).size
          !== value.length) {
      fail('must have unique items');
    }
    const prefix = Array.isArray(schema.prefixItems) ? schema.prefixItems : [];
    prefix.forEach((sub, i) => {
      if (i < value.length) nested(sub, value[i], `${at}[${i}]`);
    });
    if (schema.items === false && value.length > prefix.length) {
      fail(`must have <= ${prefix.length} items`);
    } else if (schema.items !== undefined && schema.items !== false) {
      for (let i = prefix.length; i < value.length; i += 1) {
        nested(schema.items, value[i], `${at}[${i}]`);
      }
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) fail(`is missing required '${key}'`);
    }
    const properties = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        nested(properties[key], item, `${at}.${key}`);
      } else if (schema.additionalProperties === false) {
        fail(`has unexpected property '${key}'`);
      }
    }
  }
  if (schema.allOf !== undefined) {
    schema.allOf.forEach((sub) => nested(sub, value, at));
  }
  if (schema.anyOf !== undefined
      && !schema.anyOf.some((sub) => errorsFor(sub, value, defs, at).length === 0)) {
    fail('must match at least one anyOf option');
  }
  if (schema.oneOf !== undefined
      && schema.oneOf.filter((sub) =>
        errorsFor(sub, value, defs, at).length === 0).length !== 1) {
    fail('must match exactly one oneOf option');
  }
  if (schema.if !== undefined) {
    const branch = errorsFor(schema.if, value, defs, at).length === 0
      ? schema.then : schema.else;
    if (branch !== undefined) nested(branch, value, at);
  }
  return errors;
}
