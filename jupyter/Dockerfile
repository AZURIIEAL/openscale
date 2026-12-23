FROM jupyter/scipy-notebook:2023-10-20
# OpenScale's own notebook editor (frontend/src/domains/notebooks) is the UI,
# over Jupyter Server's REST and kernel APIs. JupyterLab opens the same files.
COPY jupyter_server_config.py /home/jovyan/.jupyter/jupyter_server_config.py
RUN pip install --no-cache-dir pandas==2.3.3 pyarrow
# openscale.dataset() / openscale.sql() for notebooks (libs/openscale, from
# the `libs` build context: docker-compose.yml, scripts/build-images.sh).
COPY --from=libs --chown=jovyan:users openscale /tmp/openscale
RUN pip install --no-cache-dir /tmp/openscale && rm -rf /tmp/openscale
COPY openscale_jupyter.py /opt/conda/lib/python3.11/site-packages/
COPY --chown=jovyan:users ipython_startup.py /home/jovyan/.ipython/profile_default/startup/00-openscale.py
