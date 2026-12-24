import React from 'react';
import { Linking } from 'react-native';
import { WebView } from 'react-native-webview';
import { colors } from '../components/ui';
import { GUIDE_HTML } from './guideHtml';

/** The user guide, bundled with the app so it works offline. Outside links open in the browser. */
export function GuideView() {
  return (
    <WebView
      originWhitelist={['*']}
      source={{ html: GUIDE_HTML ?? '', baseUrl: 'about:blank' }}
      style={{ flex: 1, backgroundColor: colors.bg }}
      onShouldStartLoadWithRequest={(req) => {
        if (/^https?:/i.test(req.url)) {
          void Linking.openURL(req.url);
          return false;
        }
        return true;
      }}
    />
  );
}
