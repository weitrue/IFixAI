import React, { useEffect, useState } from 'react';
import { format as formatSQL } from 'sql-formatter';
import { readUrlChoice, writeUrlParam } from '../../utils/urlState';
import '../../styles/components/JSONFormatter.css';
import '../../styles/components/CodeFormatter.css';

type CodeLanguage = 'go' | 'sql';
type KeywordCase = 'upper' | 'lower' | 'preserve';

const MAX_LENGTH = 50000;

const LANGUAGES: { id: CodeLanguage; label: string; placeholder: string }[] = [
  {
    id: 'go',
    label: 'Go',
    placeholder: 'package main\n\nfunc main(){fmt.Println("hello")}\n\n支持完整文件，也支持不带 package 的代码片段',
  },
  {
    id: 'sql',
    label: 'SQL',
    placeholder: 'select id,name from user where status=1 and age>18 order by id desc',
  },
];

const SQL_DIALECTS = [
  { value: 'sql', label: '标准 SQL' },
  { value: 'mysql', label: 'MySQL' },
  { value: 'mariadb', label: 'MariaDB' },
  { value: 'postgresql', label: 'PostgreSQL' },
  { value: 'sqlite', label: 'SQLite' },
  { value: 'transactsql', label: 'SQL Server (T-SQL)' },
  { value: 'plsql', label: 'Oracle (PL/SQL)' },
] as const;

type SQLDialect = (typeof SQL_DIALECTS)[number]['value'];

type GoFormatFn = (source: string) => string;

// gofmt 的 wasm 体积较大，首次格式化 Go 时才加载，失败后清空缓存以便重试
let goFormatterPromise: Promise<GoFormatFn> | null = null;

const loadGoFormatter = (): Promise<GoFormatFn> => {
  if (!goFormatterPromise) {
    goFormatterPromise = import('@wasm-fmt/gofmt/vite')
      .then(async (mod) => {
        await mod.default();
        return (source: string) => mod.format(source);
      })
      .catch((error) => {
        goFormatterPromise = null;
        throw error;
      });
  }
  return goFormatterPromise;
};

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error || '未知错误');
};

const CODE_LANGUAGES: readonly CodeLanguage[] = ['go', 'sql'];

const CodeFormatter: React.FC = () => {
  const [language, setLanguage] = useState<CodeLanguage>(() => readUrlChoice('lang', CODE_LANGUAGES) ?? 'go');

  // 当前语言写进地址栏，刷新后保持不变；离开代码格式化时清掉
  useEffect(() => {
    writeUrlParam('lang', language);
  }, [language]);

  useEffect(
    () => () => {
      writeUrlParam('lang', null);
    },
    []
  );

  const [inputText, setInputText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [formatting, setFormatting] = useState(false);
  const [copied, setCopied] = useState(false);

  const [sqlDialect, setSqlDialect] = useState<SQLDialect>('mysql');
  const [keywordCase, setKeywordCase] = useState<KeywordCase>('upper');
  const [indentSize, setIndentSize] = useState(2);

  const currentLanguage = LANGUAGES.find((item) => item.id === language) || LANGUAGES[0];

  const resetResult = () => {
    setOutputText('');
    setErrorMessage('');
    setCopied(false);
  };

  const handleLanguageChange = (next: CodeLanguage) => {
    if (next === language) return;
    setLanguage(next);
    resetResult();
  };

  const handleFormat = async () => {
    if (!inputText.trim()) {
      setOutputText('');
      setErrorMessage('请输入需要格式化的代码');
      return;
    }

    setFormatting(true);
    setErrorMessage('');
    setCopied(false);

    try {
      if (language === 'go') {
        const goFormat = await loadGoFormatter();
        setOutputText(goFormat(inputText));
      } else {
        setOutputText(
          formatSQL(inputText, {
            language: sqlDialect,
            tabWidth: indentSize,
            keywordCase,
          })
        );
      }
    } catch (error) {
      setOutputText('');
      setErrorMessage(`格式化失败：${toErrorMessage(error)}`);
    } finally {
      setFormatting(false);
    }
  };

  const handleCopy = async () => {
    const textToCopy = outputText || inputText;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      console.error('Failed to copy:', error);
    }
  };

  const handleClear = () => {
    setInputText('');
    resetResult();
  };

  const handleUseOutput = () => {
    if (!outputText) return;
    setInputText(outputText);
    resetResult();
  };

  return (
    <div className="json-formatter code-formatter">
      <div className="formatter-content">
        <div className="formatter-title-section">
          <h2>代码格式化</h2>
        </div>

        <div className="language-tabs" role="tablist">
          {LANGUAGES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={language === item.id}
              className={`language-tab ${language === item.id ? 'active' : ''}`}
              onClick={() => handleLanguageChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="input-section">
          <div className="input-header">
            <label>输入 {currentLanguage.label} 代码</label>
          </div>
          <textarea
            className={`text-input ${errorMessage ? 'input-error' : ''}`}
            placeholder={currentLanguage.placeholder}
            value={inputText}
            spellCheck={false}
            onChange={(e) => setInputText(e.target.value.substring(0, MAX_LENGTH))}
            rows={12}
          />
          {errorMessage && <div className="error-message code-error-message">{errorMessage}</div>}
          <div className="char-counter">
            {inputText.length} / {MAX_LENGTH}
          </div>
        </div>

        <div className="button-group">
          <h3 className="button-group-title">操作</h3>
          <div className="button-row">
            <button className="btn-green" onClick={handleFormat} disabled={formatting || !inputText.trim()}>
              {formatting ? '格式化中...' : '格式化'}
            </button>
            <button className="btn-orange" onClick={handleCopy} disabled={!outputText && !inputText}>
              {copied ? '已复制' : '复制'}
            </button>
            <button className="btn-red" onClick={handleClear}>
              清空
            </button>
          </div>
        </div>

        <div className="settings-section">
          {language === 'go' ? (
            <div className="settings-note">Go 使用官方 gofmt 规则格式化，缩进固定为 Tab，无需配置。</div>
          ) : (
            <div className="settings-row">
              <label className="settings-label">
                方言：
                <select
                  value={sqlDialect}
                  onChange={(e) => setSqlDialect(e.target.value as SQLDialect)}
                  className="indent-select"
                >
                  {SQL_DIALECTS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="settings-label">
                关键字：
                <select
                  value={keywordCase}
                  onChange={(e) => setKeywordCase(e.target.value as KeywordCase)}
                  className="indent-select"
                >
                  <option value="upper">大写</option>
                  <option value="lower">小写</option>
                  <option value="preserve">保持原样</option>
                </select>
              </label>
              <label className="settings-label">
                缩进：
                <select
                  value={indentSize}
                  onChange={(e) => setIndentSize(Number(e.target.value))}
                  className="indent-select"
                >
                  <option value={2}>2 空格</option>
                  <option value={4}>4 空格</option>
                </select>
              </label>
            </div>
          )}
        </div>

        {outputText && (
          <div className="output-section">
            <div className="output-header">
              <label>格式化结果</label>
              <div className="output-actions">
                <button className="copy-button-small" onClick={handleUseOutput}>
                  作为输入
                </button>
                <button className="copy-button-small" onClick={handleCopy}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                  {copied ? '已复制' : '复制'}
                </button>
              </div>
            </div>
            <textarea className="text-output code-output" value={outputText} readOnly spellCheck={false} rows={12} />
            <div className="char-counter">{outputText.length} 字符</div>
          </div>
        )}

        <div className="hint-section">
          <div className="hint-title">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="16" x2="12" y2="12"></line>
              <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
            使用提示
          </div>
          <ul className="hint-list">
            <li>代码只在浏览器本地格式化，不会上传到服务器</li>
            <li>Go 使用 gofmt 同款规则，语法错误会提示行号和列号</li>
            <li>SQL 解析失败时，请先在“方言”中选择对应的数据库类型</li>
            <li>多条 SQL 请用分号分隔，格式化后会自动空行隔开</li>
          </ul>
        </div>
      </div>
    </div>
  );
};

export default CodeFormatter;
