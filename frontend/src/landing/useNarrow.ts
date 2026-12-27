import { useEffect, useState } from 'react';

const NARROW = '(max-width: 639px)';

/** True on phones, where drawings shrink and their type must be enlarged to stay readable. */
export const useNarrow = () => {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const update = () => setNarrow(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return narrow;
};
