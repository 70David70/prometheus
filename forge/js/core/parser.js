// forge/js/core/parser.js
// Thin wrapper: the parser itself is shared with the /v1 facade.
import { marked } from 'marked';
import { parseAgentResponse as parse } from '/shared/parser-core.mjs';

export function parseAgentResponse(text) {
  return parse(text, (t) => marked.lexer(t));
}