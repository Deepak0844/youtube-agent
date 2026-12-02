"""Makes the models: all of them, or the ones named after "--"."""
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import person  # noqa: E402
import street  # noqa: E402
from common import clear  # noqa: E402

MAKERS = {**{f"person-{n}": f for n, f in person.PEOPLE.items()}, **street.MAKERS}

wanted = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
for name in wanted or MAKERS:
    if name not in MAKERS:
        raise SystemExit(f"no such model: {name}. There are: {', '.join(MAKERS)}")
    clear()
    MAKERS[name]()
