"""Loads the demo's components from `components/permit/`, the folder Langflow reads them from.

Langflow loads each component file by path, not as a package, so the flows and the tests do the
same. Each module is registered in `sys.modules` because Langflow reads a component's source
through `inspect` to store it in a flow.
"""

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

COMPONENTS_DIR = Path(__file__).resolve().parent.parent / 'components' / 'permit'


def load_component_module(name: str) -> ModuleType:
    """Import `components/permit/<name>.py` once and return the module.

    Raises:
        FileNotFoundError: When the component file does not exist.
    """
    module_name = f'permit_langflow_demo_{name}'
    if module := sys.modules.get(module_name):
        return module
    path = COMPONENTS_DIR / f'{name}.py'
    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None or not path.is_file():
        msg = f'No Langflow component at {path}'
        raise FileNotFoundError(msg)
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module
