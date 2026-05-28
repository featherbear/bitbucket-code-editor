<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { EditorState, type Extension } from '@codemirror/state';
  import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
  import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
  import {
    autocompletion,
    completionKeymap,
    closeBrackets,
    closeBracketsKeymap
  } from '@codemirror/autocomplete';
  import { lintKeymap } from '@codemirror/lint';
  import {
    bracketMatching,
    defaultHighlightStyle,
    foldGutter,
    foldKeymap,
    indentOnInput,
    syntaxHighlighting
  } from '@codemirror/language';
  import { languageForFilename, jsonSchemaExtensions } from './languages';

  interface Props {
    value: string;
    filename?: string;
    readOnly?: boolean;
    jsonSchema?: unknown;
    onChange?: (next: string) => void;
  }

  let {
    value = $bindable(''),
    filename = '',
    readOnly = false,
    jsonSchema,
    onChange
  }: Props = $props();

  let host: HTMLDivElement;
  let view: EditorView | undefined;

  function buildExtensions(): Extension[] {
    const lang = languageForFilename(filename);
    const base: Extension[] = [
      lineNumbers(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      history(),
      foldGutter(),
      bracketMatching(),
      closeBrackets(),
      indentOnInput(),
      autocompletion(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...closeBracketsKeymap,
        ...lintKeymap,
        indentWithTab
      ]),
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          const next = u.state.doc.toString();
          value = next;
          onChange?.(next);
        }
      })
    ];
    base.push(...lang.extensions);
    if (jsonSchema && /\.(json|jsonc)$/i.test(filename)) {
      base.push(...jsonSchemaExtensions(jsonSchema));
    }
    return base;
  }

  function rebuild(initial: string) {
    if (view) view.destroy();
    view = new EditorView({
      state: EditorState.create({ doc: initial, extensions: buildExtensions() }),
      parent: host
    });
  }

  onMount(() => {
    rebuild(value);
  });

  onDestroy(() => {
    view?.destroy();
  });

  // Re-create when filename or schema changes (language switch).
  $effect(() => {
    void filename;
    void jsonSchema;
    if (host) rebuild(value);
  });

  // Keep external value in sync (e.g., when loading a different file).
  $effect(() => {
    if (view && value !== view.state.doc.toString()) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value }
      });
    }
  });
</script>

<div bind:this={host} class="h-full w-full overflow-hidden border border-slate-200 rounded-md bg-white"></div>
