from pathlib import Path

root = Path(__file__).resolve().parent
template = (root / 'template.html').read_text()
core = (root / 'app.js').read_text().replace('/* STUDY_FACTORY */',(root/'study.js').read_text())
core=core.replace('/* BOARD_FACTORY */',(root/'board.js').read_text())
core=core.replace('/* AGENT_FACTORY */',(root/'specs.js').read_text()+'\n'+(root/'agent.js').read_text())
ui = (root / 'ui.js').read_text()
more = (root / 'ui-more.js').read_text()
more = more.replace('/* CHAT_WORKSPACE */', (root / 'enhancements.js').read_text())
more = more.replace('/* ONLINE_SPEECH */', (root / 'online-speech.js').read_text())
more = more.replace('/* LEARNING_UI */', (root / 'learning-ui.js').read_text())
more = more.replace('/* READER_RECORD_UI */', (root / 'reader-record-ui.js').read_text())
more = more.replace('/* OUTPUT_UI */', (root / 'output-ui.js').read_text())
more = more.replace('/* RECORD_HEALTH_UI */', (root / 'record-health-ui.js').read_text())
more = more.replace('/* V15_UI */', (root / 'v15-ui.js').read_text())
more = more.replace('/* DECISION_UI */', (root / 'decision-ui.js').read_text())
events = '\n'.join((root / f).read_text() for f in ['archive.js','github.js','device.js','graph.js','exchange-ui.js','board-ui.js','ui-events.js'])
ui = ui.replace('/* UI_MORE */', more.replace('/* UI_EVENTS */', events))
script = core.replace('/* UI_CODE */', ui)
# Keep the dev server's live-reload injector from mistaking HTML strings in the
# review exporter for the actual document end. JS decodes these escapes normally.
script = script.replace('</body', '<\\/body').replace('</head', '<\\/head')
if '</script' in script.lower():
    raise RuntimeError('Inline script contains a closing script tag')
css = '\n'.join((root / name).read_text() for name in ['app.css','enhancements.css','online-speech.css','learning.css','reader-record.css','v15.css','v17.css','v18.css','v19.css','output.css','decision.css','exchange.css','board.css'])
html = template.replace('/* APP_CSS */', css).replace('/* APP_JS */', script)
out = root / 'dist'
out.mkdir(exist_ok=True)
(out / 'index.html').write_text(html)
print(f'Built {out / "index.html"}: {len(html.encode()):,} bytes')
