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

# The Notebooks screen drives JupyterLab from the console page (same
# origin): it opens and creates notebooks, hides JupyterLab's header and
# side bars, and matches the console's theme through window.jupyterapp.
c.LabApp.expose_app_in_browser = True
