export function syntheticDoclingReport(lines: readonly string[]) {
  const texts = lines.map((text, index) => ({
    self_ref: '#/texts/' + index,
    label: index === 0 ? 'title' : 'text',
    text,
    prov: [
      {
        page_no: 1,
        bbox: { l: 10, t: index * 20, r: 500, b: index * 20 + 10, coord_origin: 'TOPLEFT' },
      },
    ],
  }));
  return Response.json({
    status: 'success',
    document: {
      json_content: {
        schema_name: 'DoclingDocument',
        version: '1.8.0',
        body: { children: texts.map(({ self_ref }) => ({ $ref: self_ref })) },
        groups: [],
        tables: [],
        texts,
        pages: { '1': { page_no: 1, size: { width: 600, height: 800 } } },
      },
    },
    errors: [],
  });
}
