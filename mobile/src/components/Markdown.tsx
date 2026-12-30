import { Fragment, useMemo } from 'react';
import type { ReactNode } from 'react';
import { parseMarkdown } from '@/lib/markdown';
import type { Block, InlineToken } from '@/lib/markdown';
import { openExternal } from '@/platform/openExternal';

function Inline({ tokens }: { tokens: InlineToken[] }) {
  return (
    <>
      {tokens.map((tok, i) => {
        if (tok.type === 'text') return <Fragment key={i}>{tok.value}</Fragment>;
        if (tok.type === 'strong') return <strong key={i}>{tok.value}</strong>;
        if (tok.type === 'em') return <em key={i}>{tok.value}</em>;
        if (tok.type === 'code')
          return (
            <code key={i} className="md-inline-code">
              {tok.value}
            </code>
          );
        return (
          <a
            key={i}
            className="md-link"
            href={tok.href}
            onClick={(e) => {
              e.preventDefault();
              void openExternal(tok.href);
            }}
          >
            {tok.value}
          </a>
        );
      })}
    </>
  );
}

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.type) {
    case 'paragraph':
      return (
        <p key={key}>
          {block.lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              <Inline tokens={line} />
            </Fragment>
          ))}
        </p>
      );
    case 'heading': {
      const Tag = `h${Math.min(4, block.level + 1)}` as 'h2' | 'h3' | 'h4' | 'h5';
      return (
        <Tag key={key} className="md-heading">
          <Inline tokens={block.text} />
        </Tag>
      );
    }
    case 'code':
      return (
        <div key={key} className="md-code">
          {block.lang && <span className="md-code-lang">{block.lang}</span>}
          <pre>
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag key={key} className="md-list">
          {block.items.map((item, i) => (
            <li key={i}>
              <Inline tokens={item} />
            </li>
          ))}
        </ListTag>
      );
    }
    case 'quote':
      return (
        <blockquote key={key} className="md-quote">
          {block.lines.map((line, i) => (
            <p key={i}>
              <Inline tokens={line} />
            </p>
          ))}
        </blockquote>
      );
    case 'hr':
      return <hr key={key} className="md-hr" />;
    default:
      return null;
  }
}

export function Markdown({ source }: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return <div className="markdown">{blocks.map((b, i) => renderBlock(b, i))}</div>;
}
