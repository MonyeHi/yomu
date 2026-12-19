"""Reviewed formation evidence only. Exact readings guard against homographs."""
from urllib.parse import quote

# Japanese Wiktionary sections checked 2026-12-19. Never infer a historical
# relationship just from a shared glyph. Each record covers a specific reading.
ENTRIES = {
    ('花火','はなび'): [('花','はな'), ('火','ひ')],
    ('着物','きもの'): [('着る','きる'), ('物','もの')],
    ('電話','でんわ'): [('電','でん'), ('話','わ')],
}


def corroboration(a,b):
    for compound,root in [(a,b),(b,a)]:
        key=(compound['lemma'],compound.get('reading'))
        if (root['lemma'],root.get('reading')) in ENTRIES.get(key,()):
            return 'https://en.wiktionary.org/wiki/'+quote(key[0])+'#Japanese'
