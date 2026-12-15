FROM jupyter/scipy-notebook:2023-10-20
COPY jupyter_server_config.py /home/jovyan/.jupyter/jupyter_server_config.py
# Defaults for JupyterLab's settings: it opens one document at a time, with
# no status bar and no news feed. The Notebooks screen supplies the rest of
# the chrome (see frontend/src/domains/notebooks).
COPY overrides.json /opt/conda/share/jupyter/lab/settings/overrides.json
RUN pip install --no-cache-dir pandas==2.3.3 pyarrow
