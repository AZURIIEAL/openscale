FROM jupyter/scipy-notebook:2023-10-20
# Only Jupyter Server's REST and kernel APIs are used: OpenScale's own
# notebook editor (frontend/src/domains/notebooks) is the UI.
COPY jupyter_server_config.py /home/jovyan/.jupyter/jupyter_server_config.py
RUN pip install --no-cache-dir pandas==2.3.3 pyarrow
