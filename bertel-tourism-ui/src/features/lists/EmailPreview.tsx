'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Le courriel réellement envoyé (même rendu que /api/lists/send), isolé des styles de l'application. */
export default function EmailPreview({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(480);
  const fit = useCallback(() => {
    const body = frame.current?.contentDocument?.body;
    if (body) setHeight(Math.ceil(body.getBoundingClientRect().height));
  }, []);
  // La hauteur suit la largeur (mise en page « téléphone » sous 480 px).
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !frame.current) return undefined;
    const observer = new ResizeObserver(fit);
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [fit]);
  // Bac à sable sans script : `base target` neutralise les liens, l'ouverture de fenêtre étant interdite.
  return (
    <iframe
      ref={frame}
      title="Aperçu de l’e-mail"
      sandbox="allow-same-origin"
      srcDoc={html.replace('<head>', '<head><base target="_blank">')}
      onLoad={fit}
      className="block w-full border-0"
      style={{ height }}
    />
  );
}
