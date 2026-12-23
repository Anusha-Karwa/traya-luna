"""Makes the Luna scoring guide the audit's only instructions.

The prompt that build_prompt.py writes carries the base prompt's own instructions (role, precedence, status values,
language handling, global rules, product science, edge cases, compare mode, behaviour, calibration rules) around the
framework. Those were written for the mentor write-up, not for the dashboard. This keeps only:
  - the Luna scoring guide (build/luna_prompt.txt), as the instructions;
  - the call data: run control, CRM / call variables, transcript (and the manual audit slot for comparisons);
  - what comes from the framework sheet: the 14 Dec rulings, the call facts and the framework rows;
  - the list of rows to fill, in order (the dashboard adds the answer format at the end).

    python3 build/luna_only.py app/prompt.txt        rewrites the file in place
"""
import re
import sys

VERSION = 'Scoring guide P-v13 (23 Dec 2026), paired with framework FL-v2.6'

DROP = ['role', 'calibration_rules', 'precedence', 'how_to_read', 'status_values', 'language_handling',
        'global_audit_rules', 'edge_cases', 'product_science', 'compare_mode', 'behaviour']


def luna_only(prompt):
    guide = re.search(r'<scoring_guide>\n.*?\n</scoring_guide>\n', prompt, re.S)
    assert guide, 'no <scoring_guide> in the prompt'
    prompt = prompt.replace(guide.group(0), '', 1)
    for tag in DROP:
        prompt = re.sub(r'\n<%s>\n.*?\n</%s>\n' % (tag, tag), '\n', prompt, flags=re.S)
    prompt = re.sub(r'<!-- ═+ HARD-CODED RULES ═+ -->\n', '', prompt)
    # the product-science note the builder appends after </product_science>
    prompt = re.sub(r'\nStage → serum \(14 Dec\):.*?\(ruling\)\.\n', '\n', prompt, flags=re.S)
    # the call facts keep the framework's list; the base prompt's own instructions above it go
    prompt = re.sub(r'(<step_0_call_facts>\n).*?(?=^F01 )',
                    lambda m: m.group(1) + 'The framework\'s call facts (DATA INPUTS) for this visit. Give each one in "facts".\n',
                    prompt, count=1, flags=re.S | re.M)
    # the row list stays; the base prompt's note on how the dashboard scores goes
    prompt = re.sub(r'(<output_audit_mode>\n.*?\nThe full order is: [^\n]*\n).*?(</output_audit_mode>)', r'\1\2',
                    prompt, count=1, flags=re.S)
    prompt = re.sub(r'(<call_variables>\n)<!--.*?-->\n', lambda m: m.group(1) + "<!-- From the framework's DATA INPUTS column and the CRM sheet. UNKNOWN = not supplied. -->\n",
                    prompt, count=1, flags=re.S)
    # the scoring guide is the instruction set: where the sheet's rulings, rows or criticality disagree with it, it wins
    note = ('The scoring guide at the top of this prompt wins wherever a ruling below, a row\'s PASS / FAIL / NA text or its '
            'criticality disagrees with it.\n')
    for tag in ('<rulings_14_dec>\n', '<in_store_framework>\n'):
        if tag + note not in prompt:
            prompt = prompt.replace(tag, tag + note, 1)
    prompt = re.sub(r'\A<!-- Prompt P-v5 .*?-->\n', lambda m: '<!-- ' + VERSION + ' -->\n', prompt, count=1)
    prompt = prompt.replace('<system_prompt>\n', '<system_prompt>\n\n' + guide.group(0), 1)
    prompt = re.sub(r'\n{3,}', '\n\n', prompt)
    for tag in DROP:
        assert '<%s>' % tag not in prompt, tag
    return prompt


if __name__ == '__main__':
    path = sys.argv[1]
    text = open(path, encoding='utf-8').read()
    open(path, 'w', encoding='utf-8', newline='\n').write(luna_only(text))
