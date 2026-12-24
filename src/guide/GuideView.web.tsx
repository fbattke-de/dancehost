import React from 'react';

/** Web: the guide is served as its own page, /guide.html. */
export function GuideView() {
  return <iframe src="/guide.html" title="User guide" style={{ flex: 1, border: 0, width: '100%', height: '100%' }} />;
}
