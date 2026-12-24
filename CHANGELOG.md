# Changelog

`@tracova/core`, `@tracova/react` and `@tracova/react-native` share one version. Versions follow [Semantic Versioning](https://semver.org). Below 1.0, a minor version may change the API; it is then listed under **Changed**.

## 0.1.1 (2026-12-24)

- Clicks and changed fields are breadcrumbs, and steps of a session replay: the element's name in the code, never its text or value (React)
- Navigation breadcrumbs say which page was opened (React)

## 0.1.0 (2026-12-24)

The first version.

- Uncaught errors, promise rejections and `ErrorBoundary`, with breadcrumbs, user, tags, contexts, attachments and state snapshots
- Page loads, navigations, screens and requests as traces that continue in the backend; Core Web Vitals (React)
- Session replay around errors, masked in the browser (React)
- Metrics, logs and page-load CPU profiles (profiles: React only)
- Release health; an offline queue for React Native
