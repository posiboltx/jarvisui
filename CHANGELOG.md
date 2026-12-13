# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

First public release. JarvisUI has been used inside Posibolt's own web applications; this release
publishes the same library as a standalone package, with these differences from the internal
version:

### Added

- `setResponseAdapter(adapter)` and `apiResponseAdapter`: the way server answers are read is now
  pluggable. An adapter maps an answer to one of `ok`, `confirm`, `accepted`, `unauthorized` or
  `error`, and says how a confirmed command is resent (`confirmUrl`, `confirmData`). The default,
  `apiResponseAdapter`, reads the same `{ httpHeaders, httpStatusCode, message, data,
  otherParams, errorCode }` envelope as before, with the same results.
- `registerErrorHandler` takes an optional fourth handler, `fieldErrorHandler(fieldErrors, code)`,
  called for a failed request that carries field errors when the command has no `onError`.
  Without it, the error handler receives the message.
- `setMessages(partial)`: every user-facing text the library produces on its own (timeouts,
  file too large, server error, download error, pending-activity timeout, the `All` option, the
  tooltip of an empty matrix cell) can be replaced, for example to translate them.

### Changed

- The internal version showed field errors through an application-specific helper; that
  dependency is gone (see `fieldErrorHandler` above). The package has no imports.
- The default message for HTTP 413 is now `The file is too large` (it named a fixed size limit).
- When a command whose URL already has a query string is resent after a confirmation (array body
  or `multipart`), `confirm=true` is now appended with `&` instead of a second `?`. A `multipart`
  command used to always append `?confirm=true`.
