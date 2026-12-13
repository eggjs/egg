import assert from 'node:assert/strict';

import { describe, it } from 'vite-plus/test';

import { Model, Attribute, ModelMetaBuilder, ModelMetadata, AttributeMeta, IndexMeta } from '../../src/index.js';
import { Foo } from '../fixtures/Foo.js';

describe('test/builder/ModelMetaBuilder.test.ts', () => {
  it('should preserve default table and column names for acronyms, ordinals and accents', () => {
    @Model()
    class OAuth2Policy {
      @Attribute('boolean')
      is1stParty: boolean;

      @Attribute('varchar(20)')
      caféName: string;
    }

    const meta = new ModelMetaBuilder(OAuth2Policy).build();
    assert.equal(meta.tableName, 'o_auth_2_policies');
    assert.deepStrictEqual(
      meta.attributes.map((attribute) => attribute.attributeName),
      ['is_1st_party', 'cafe_name'],
    );
  });

  it('should work', () => {
    const builder = new ModelMetaBuilder(Foo);
    const meta = builder.build();
    assert.deepStrictEqual(
      meta,
      new ModelMetadata(
        'a_db',
        'a_foo_table',
        [
          new AttributeMeta('int', 'id', 'pid', false, true, true, false),
          new AttributeMeta('varchar(20)', 'name', 'name', true, false, false, false),
          new AttributeMeta('varchar(20)', 'foo', 'foo', true, false, false, true),
        ],
        [new IndexMeta('uk_name', ['name'], true, false)],
      ),
    );
  });
});
