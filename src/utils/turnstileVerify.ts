/**
 * turnstileVerify.ts
 * Server-side and Worker-side verification for Cloudflare Turnstile tokens.
 */

const DEV_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA';

export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp?: string,
  secretKeyOverride?: string,
  options?: { isProduction?: boolean }
): Promise<{ success: boolean; error?: string }> {
  const configuredSecret = (
    secretKeyOverride ||
    (typeof process !== 'undefined' ? process.env.TURNSTILE_SECRET_KEY : '') ||
    ''
  ).trim();

  const isProd =
    options?.isProduction !== undefined
      ? options.isProduction
      : typeof process !== 'undefined' && process.env.NODE_ENV === 'production';

  if (!token || typeof token !== 'string' || !token.trim()) {
    return {
      success: false,
      error: 'Please complete the verification check before submitting.'
    };
  }

  // Fail closed in production if TURNSTILE_SECRET_KEY is missing or still set to Cloudflare's dummy test key
  if (isProd && (!configuredSecret || configuredSecret === DEV_TEST_SECRET_KEY)) {
    return {
      success: false,
      error: 'Verification service is not configured yet. Please contact the administrator.'
    };
  }

  const secretKey = configuredSecret || DEV_TEST_SECRET_KEY;

  try {
    const formData = new URLSearchParams();
    formData.append('secret', secretKey);
    formData.append('response', token.trim());
    if (remoteIp) {
      formData.append('remoteip', remoteIp);
    }

    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData
    });

    if (!verifyRes.ok) {
      return {
        success: false,
        error: 'Verification service returned an unexpected error. Please try again.'
      };
    }

    const outcome = (await verifyRes.json()) as { success: boolean; 'error-codes'?: string[] };
    if (outcome.success) {
      return { success: true };
    }

    return {
      success: false,
      error: 'Verification failed or expired. Please complete the check again.'
    };
  } catch {
    return {
      success: false,
      error: 'Unable to reach verification service. Please try again.'
    };
  }
}
