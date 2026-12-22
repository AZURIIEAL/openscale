import { ChartColumn, Database, FlaskConical, House, NotebookText, Radio, Server, Settings2, Terminal, Workflow } from 'lucide-react';

/** One icon per screen, named for the screen so navigation.ts stays free of
 * library names. */
export const HomeIcon = House;
export const PipelinesIcon = Workflow;
export const SqlEditorIcon = Terminal;
export const DataCatalogIcon = Database;
export const NotebooksIcon = NotebookText;
export const MlWorkbenchIcon = FlaskConical;
export const StreamingIcon = Radio;
export const DashboardsIcon = ChartColumn;
export const InfrastructureIcon = Server;
export const ConnectionsIcon = Settings2;
