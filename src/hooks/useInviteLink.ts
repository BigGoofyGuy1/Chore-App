import { useEffect, useState } from 'react';
import { Linking } from 'react-native';

export function extractInviteCodeFromUrl(url: string | null) {
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const code = parsed.searchParams.get('code');
    if (code) return code.trim().toUpperCase();
  } catch (error) {
    console.warn('Failed to parse invite URL', error);
  }

  const match = url.match(/[?&]code=([A-Z0-9]+)/i);
  return match ? match[1].toUpperCase() : null;
}

/** The invite code from a join link that opened the app, if any. */
export function useInviteLink() {
  const [inviteCode, setInviteCode] = useState<string | null>(null);

  useEffect(() => {
    const apply = (url: string | null) => {
      const code = extractInviteCodeFromUrl(url)?.trim().toUpperCase();
      if (code) setInviteCode(code);
    };

    Linking.getInitialURL()
      .then(apply)
      .catch((error) => console.error('Failed to read initial URL', error));

    const subscription = Linking.addEventListener('url', ({ url }) => apply(url));
    return () => subscription.remove();
  }, []);

  return { inviteCode, clearInviteCode: () => setInviteCode(null) };
}
