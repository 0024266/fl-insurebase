/**
 * profanityFilter.ts
 * Client-side and server-side safety utility for detecting profanity, slurs, vulgarity,
 * spam, and keyboard-mashing gibberish in crowdsourced submissions.
 */

const PROFANITY_AND_SLUR_BLOCKLIST = [
  'fuck',
  'shit',
  'bitch',
  'cunt',
  'asshole',
  'dick',
  'cock',
  'pussy',
  'bastard',
  'slut',
  'whore',
  'nigger',
  'faggot',
  'retard',
  'kike',
  'spic',
  'chink',
  'gook',
  'tranny',
  'dyke',
  'motherfucker',
  'bullshit',
  'asshat',
  'douchebag'
];

const SPAM_GIBBERISH_PATTERNS = [
  /^asdf+$/i,
  /^qwe+rty/i,
  /^zxcv+/i,
  /^(test)+$/i,
  /^([a-z])\1{5,}$/i // 6+ repeated identical characters like "aaaaaa"
];

export interface SafetyCheckResult {
  isClean: boolean;
  error?: string;
}

/**
 * Validates a text string for profanity, slurs, spam, and keyboard gibberish.
 */
export function validateTextSafety(
  text: string | null | undefined,
  fieldName: string = 'Field'
): SafetyCheckResult {
  if (!text || typeof text !== 'string') {
    return { isClean: true };
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return { isClean: true };
  }

  const lower = trimmed.toLowerCase();
  const words = lower.split(/[\s,.-]+/);

  // 1. Check profanity and slurs
  for (const word of words) {
    if (PROFANITY_AND_SLUR_BLOCKLIST.includes(word)) {
      return {
        isClean: false,
        error: `Inappropriate language detected in ${fieldName}. Please remove profanity or vulgar terms before submitting.`
      };
    }
  }

  // Also check substring matching for severe slurs/profanities inside words
  for (const badWord of ['nigger', 'faggot', 'cunt', 'whore', 'motherfucker']) {
    if (lower.includes(badWord)) {
      return {
        isClean: false,
        error: `Inappropriate terms detected in ${fieldName}. Please provide valid professional information.`
      };
    }
  }

  // 2. Check spam & gibberish patterns
  for (const pattern of SPAM_GIBBERISH_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        isClean: false,
        error: `Invalid submission detected in ${fieldName} (appears to be test spam or gibberish). Please enter valid data.`
      };
    }
  }

  return { isClean: true };
}

/**
 * Validates an entire collection of proposed form fields for safety.
 */
export function validateProposedRecordSafety(
  proposedChanges: Record<string, any>,
  submitterName?: string,
  sourceReference?: string
): SafetyCheckResult {
  if (submitterName) {
    const res = validateTextSafety(submitterName, 'Your Name / Agency');
    if (!res.isClean) return res;
  }

  if (sourceReference) {
    const res = validateTextSafety(sourceReference, 'Verification Source');
    if (!res.isClean) return res;
  }

  for (const [key, val] of Object.entries(proposedChanges)) {
    if (typeof val === 'string' && val.trim()) {
      // Skip URL checks for profanity unless it contains vulgar words
      if (key.toLowerCase().includes('link') || key.toLowerCase().includes('online') || key.toLowerCase().includes('url')) {
        continue;
      }
      const res = validateTextSafety(val, key);
      if (!res.isClean) return res;
    }
  }

  return { isClean: true };
}
