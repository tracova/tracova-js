# Changelog

`@tracova/core`, `@tracova/react` and `@tracova/react-native` share one version. Versions follow [Semantic Versioning](https://semver.org). Below 1.0, a minor version may change the API; it is then listed under **Changed**.

## 0.3.0 (2026-12-25)

Also the first release with everything under 0.2.0.

- `analytics: true` counts visits, clicks and actions for Tracova's Traffic page. Off by default: it keeps a random visitor id in the browser or app. `analytics: { waitForConsent: true }` with `setAnalyticsConsent` waits for the visitor's consent
- `track("signup")` counts an action, `getVisitorId()` gives the id for a deletion request
- `data-tracova-name` names an element for the click list (React)
- Bots that run the page's JavaScript are reported as bots, not as visitors (React)
- `@tracova/react/server`: `reportBot` and `botMiddleware` report crawlers that never run JavaScript, such as GPTBot, from your server

A Tracova server from before Traffic ignores all of these.

## 0.2.0 (not on npm; part of 0.3.0)

- `captureUserReport`: sends what a user writes to your team's inbox, with the release, page, last error, trace and replay
- `ReportProblem`: a "Report a problem" button and dialog (React)
- A user's report keeps the replay before it, as an error does (React)

A Tracova server from before user reports ignores them.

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
