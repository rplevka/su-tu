[out:json][timeout:{{timeout}}];

// 1. Gather all named rivers and streams in the view area
way["waterway"~"river|stream"]["name"]({{bbox}})->.all_rivers;

// 2. Identify all underground, covered, or culvert segments
way["tunnel"~"yes|culvert|flooded"]({{bbox}})->.tunnels;
way["covered"="yes"]({{bbox}})->.covered;
(way.tunnels; way.covered;)->.infrastructure;

// 3. Extract the nodes that belong to these infrastructure tunnels
node(w.infrastructure)->.tunnel_nodes;

// 4. Isolate the final downstream endpoints of all the rivers
node(w.all_rivers:-1)->.end_nodes;

// 5. SUBTRACTION: Remove any end-node that touches an underground tunnel entrance/exit
(node.end_nodes; - node.tunnel_nodes;)->.clean_endpoints;

// 6. Output only the true open-air endpoints
.clean_endpoints out geom {{limit}};
