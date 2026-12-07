declare global {
  namespace App {
    interface PageData {
      title?: string;
      description?: string;
    }
  }
}

declare module '*.md' {
  import type { Component } from 'svelte';
  const component: Component;
  export const metadata: Record<string, any>;
  export default component;
}

export {};
