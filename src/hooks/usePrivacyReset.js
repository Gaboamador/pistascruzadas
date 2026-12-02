import { useEffect } from 'react';

/* La información privada no debe quedar visible al abandonar la vista. */
function usePrivacyReset(hide) {
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        hide();
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        hide();
      }
    };

    window.addEventListener('blur', hide);
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('blur', hide);
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [hide]);
}

export default usePrivacyReset;
