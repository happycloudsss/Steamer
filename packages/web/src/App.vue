<script setup lang="ts">
import { NConfigProvider, NMessageProvider } from 'naive-ui';
import type { GlobalThemeOverrides } from 'naive-ui';

const themeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#2B7FFF',
    primaryColorHover: '#4A93FF',
    primaryColorPressed: '#1B66DB',
    successColor: '#18A058',
    warningColor: '#F0A020',
    errorColor: '#D03050',
    infoColor: '#2B7FFF',
    borderRadius: '6px',
    fontSize: '13px',
    fontWeightStrong: '600',
    textColorBase: '#1F2329',
    textColor2: '#6B7280',
    borderColor: '#E5E8EF',
  },
  Button: { fontWeight: '500' },
};
</script>

<template>
  <NConfigProvider abstract :theme-overrides="themeOverrides">
    <NMessageProvider>
      <router-view />
    </NMessageProvider>
  </NConfigProvider>
</template>
