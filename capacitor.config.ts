import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.mrsid96.hisab',
  appName: 'Hisab',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_rupeepulse',
      iconColor: '#34D399',
    },
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: '#0B0C0F',
      style: 'DARK',
    },
  },
};

export default config;
