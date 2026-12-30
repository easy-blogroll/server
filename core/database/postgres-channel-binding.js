'use strict';

import pg from 'pg';

const PLUS = 'SCRAM-SHA-256-PLUS';

// pg 8 prefers PLUS but permits fallback. Keep its private authentication
// hooks here and recheck them when upgrading pg. pg handles the SCRAM exchange.
export class ChannelBindingClient extends pg.Client {
  #verified = false;

  #reject() {
    this.connection.stream.destroy();
    this.connection.emit('error', new Error('PostgreSQL channel_binding requires SCRAM-SHA-256-PLUS over verified TLS'));
  }

  _handleAuthCleartextPassword() {
    this.#reject();
  }

  _handleAuthMD5Password() {
    this.#reject();
  }

  _handleAuthSASL(message) {
    if (!this.connection.stream.authorized || !message.mechanisms.includes(PLUS)) return this.#reject();
    super._handleAuthSASL({ mechanisms: [PLUS] });
  }

  _handleAuthSASLFinal(message) {
    if (this.saslSession?.mechanism !== PLUS) return this.#reject();
    super._handleAuthSASLFinal(message);
    // pg clears the session only after checking the server signature.
    this.#verified = this.saslSession === null;
    if (!this.#verified) this.connection.stream.destroy();
  }

  _handleReadyForQuery(message) {
    // A trust login skips all password challenges.
    if (!this.#verified || this._connectionError) return this.#reject();
    super._handleReadyForQuery(message);
  }
}
