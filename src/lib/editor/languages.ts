import type { Extension } from '@codemirror/state';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { yaml } from '@codemirror/lang-yaml';
import { xml } from '@codemirror/lang-xml';
import { java } from '@codemirror/lang-java';
import { rust } from '@codemirror/lang-rust';
import {
  jsonSchemaHover,
  jsonSchemaLinter,
  jsonCompletion,
  stateExtensions
} from 'codemirror-json-schema';
import { linter } from '@codemirror/lint';

export interface LanguageBundle {
  /** Language extensions to apply. */
  extensions: Extension[];
  /** Human-readable name. */
  name: string;
}

const byExt: Record<string, () => LanguageBundle> = {
  js: () => ({ name: 'JavaScript', extensions: [javascript()] }),
  cjs: () => ({ name: 'JavaScript', extensions: [javascript()] }),
  mjs: () => ({ name: 'JavaScript', extensions: [javascript()] }),
  jsx: () => ({ name: 'JavaScript JSX', extensions: [javascript({ jsx: true })] }),
  ts: () => ({ name: 'TypeScript', extensions: [javascript({ typescript: true })] }),
  tsx: () => ({
    name: 'TypeScript JSX',
    extensions: [javascript({ typescript: true, jsx: true })]
  }),
  json: () => ({ name: 'JSON', extensions: [json()] }),
  jsonc: () => ({ name: 'JSON with Comments', extensions: [json()] }),
  html: () => ({ name: 'HTML', extensions: [html()] }),
  htm: () => ({ name: 'HTML', extensions: [html()] }),
  css: () => ({ name: 'CSS', extensions: [css()] }),
  scss: () => ({ name: 'SCSS', extensions: [css()] }),
  md: () => ({ name: 'Markdown', extensions: [markdown()] }),
  markdown: () => ({ name: 'Markdown', extensions: [markdown()] }),
  py: () => ({ name: 'Python', extensions: [python()] }),
  yaml: () => ({ name: 'YAML', extensions: [yaml()] }),
  yml: () => ({ name: 'YAML', extensions: [yaml()] }),
  xml: () => ({ name: 'XML', extensions: [xml()] }),
  svg: () => ({ name: 'XML (SVG)', extensions: [xml()] }),
  java: () => ({ name: 'Java', extensions: [java()] }),
  rs: () => ({ name: 'Rust', extensions: [rust()] })
};

export function languageForFilename(filename: string): LanguageBundle {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const factory = byExt[ext];
  if (factory) return factory();
  return { name: 'Plain text', extensions: [] };
}

/**
 * Optional: layer JSON-Schema validation/completion/hover on top of a JSON file.
 * Pass a schema object (parsed JSON Schema). Works for JSON; YAML support can be
 * added in the future by reusing the same package's yaml entrypoints.
 */
export function jsonSchemaExtensions(schema: unknown): Extension[] {
  return [
    linter(jsonSchemaLinter(), { delay: 300 }),
    jsonSchemaHover(),
    jsonCompletion(),
    stateExtensions(schema as never)
  ];
}
