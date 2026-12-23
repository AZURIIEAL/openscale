# The console reaches Jupyter through its own origin (/jupyter/, proxied by
# the dev server and the deploy gateway), so 'self' covers the embed; the
# localhost:5173 entry keeps a direct http://localhost:8888 setup working.
# Allows the OpenScale frontend to embed this server in an <iframe>. Jupyter Server's default clickjacking protection
# (X-Frame-Options / frame-ancestors 'self') blocks cross-origin iframing
# otherwise -- this is the actual mechanism that makes the Notebooks
# screen's embed work, not anything on the Vite/frontend side.
c.ServerApp.tornado_settings = {
    "headers": {
        "Content-Security-Policy": "frame-ancestors 'self' http://localhost:5173",
    }
}

# The XSRF cookie check also trips on a cross-origin embed. Accepted here
# for the same reason auth is skipped platform-wide for v1: a local,
# single-user dev tool.
c.ServerApp.disable_check_xsrf = True

# OpenScale's notebook editor keeps one kernel per open notebook (so its
# variables survive switching away and back). Kernels nobody has used for
# an hour are shut down so they don't pile up.
c.MappingKernelManager.cull_idle_timeout = 3600
c.MappingKernelManager.cull_interval = 300
c.MappingKernelManager.cull_connected = False

# http://localhost:8888/ goes to /jupyter/lab (openscale_jupyter.py).
c.ServerApp.jpserver_extensions = {"openscale_jupyter": True}
