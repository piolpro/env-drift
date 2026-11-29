import os
import os as operating
from os import (
    environ,
    getenv as read_env,
)

a = os.environ["USED_PY"]
b = os.environ.get("PY_GET", "default")
c = os.getenv('PY_GETENV')
d = environ.get('PY_IMPORTED')
e = os.environ.setdefault('PY_SETDEFAULT', 'default')
f = read_env('PY_ALIAS')
g = operating.getenv('PY_MODULE_ALIAS')
h = os.getenv(name)
# os.getenv("PY_COMMENT")
i = """os.getenv('PY_DOCSTRING')"""
j = os.getenv("IGNORED_PY")  # env-drift-ignore
os.environ['PY_WRITE'] = 'value'
del os.environ['PY_DELETE']
