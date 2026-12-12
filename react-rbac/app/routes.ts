import { type RouteConfig, index, layout, route } from '@react-router/dev/routes';

export default [
  index('home.tsx'),
  layout('dashboard/layout.tsx', [route('overview', 'dashboard/overview.tsx')]),
] satisfies RouteConfig;
