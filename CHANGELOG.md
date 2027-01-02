# Changelog

## [1.1.0](https://github.com/easy-blogroll/server/compare/v1.0.0...v1.1.0) (2027-01-02)


### Features

* **admin:** configure and test blogroll request notifications in settings ([072dcc0](https://github.com/easy-blogroll/server/commit/072dcc06deafc95445bae5829e8b2e89f83bff27))
* **db:** migrate and verify singleton notification settings across all engines ([463b91f](https://github.com/easy-blogroll/server/commit/463b91f45c6c844de1ca417e036ef6796efdd7ed))
* **server:** deliver submission notifications and support authenticated draft tests ([b13a90a](https://github.com/easy-blogroll/server/commit/b13a90a48176c255035026b95733f4d1208a456c))


### Bug Fixes

* **notifications:** keep older deliveries from restoring cleared warnings ([93fcd88](https://github.com/easy-blogroll/server/commit/93fcd88b6912320f0d1b12184617fa117f55b1b5))

## 1.0.0 (2026-12-31)


### Features

* **admin:** drag and autosave single or selected links in page order ([efaa664](https://github.com/easy-blogroll/server/commit/efaa66468b4ce0b9c55b1d47267a3fcbfeea27a3))
* **admin:** extend the passkey catalog with 47 hardware identifiers ([dfa0283](https://github.com/easy-blogroll/server/commit/dfa02835eb3c9565b5c34f61069c18d6715fbd5c))
* **admin:** name passkeys by authenticator, browser, platform or available number ([cc79a72](https://github.com/easy-blogroll/server/commit/cc79a7261634b508b5cf4348d7a69ef40ff128fb))
* **admin:** register passkeys directly and show progress on the add button ([0458aec](https://github.com/easy-blogroll/server/commit/0458aece59e416249d68eb13fbc7a7d31fd3740f))
* **api:** save approved page order atomically with revision checks ([a56ccca](https://github.com/easy-blogroll/server/commit/a56ccca28899a3dc299ecd289f05759214df09a1))
* initialize standalone Easy Blogroll server and admin portal ([29d3912](https://github.com/easy-blogroll/server/commit/29d39127f2258f21b8d546a5572a8e7d989b1184))
* **storage:** preserve approved link positions across moderation and imports ([b2f63c5](https://github.com/easy-blogroll/server/commit/b2f63c505977f2b2a976dde054af133ddd89935a))


### Bug Fixes

* **admin:** center the borderless build secret toggle ([5ec278b](https://github.com/easy-blogroll/server/commit/5ec278b1682b3445362ffbad6fef3c5757d195f8))
* **admin:** clarify indefinite trash retention and test manual removal ([e245c01](https://github.com/easy-blogroll/server/commit/e245c01fbae743ebee2d239522cb5e54050459ff))
* **admin:** move drag handles closer to the row edge and align checkboxes ([86bac9b](https://github.com/easy-blogroll/server/commit/86bac9b84b9b24357f35ce8953ba29489cfb6b78))
* **admin:** remove rounded corners to prevent site summary text clipping ([da318e3](https://github.com/easy-blogroll/server/commit/da318e36c0814737ceb9c758e1c0ae9052cf5b6d))
* **admin:** share centered borderless reveal buttons across key fields ([f0bdd3e](https://github.com/easy-blogroll/server/commit/f0bdd3eb73e036238c568b313d6d786c8a19ad85))
* **admin:** show only numbers in the page size picker ([301839c](https://github.com/easy-blogroll/server/commit/301839c37092a02ce2ca4c4581219525fa2398b5))
* **admin:** use grid spacing for site summaries ([383035c](https://github.com/easy-blogroll/server/commit/383035c18516644b73a83f81f076d648efedaa9f))
