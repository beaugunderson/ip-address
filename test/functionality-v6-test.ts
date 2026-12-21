import * as chai from 'chai';
import { Address4 } from '../src/ipv4';
import { Address6 } from '../src/ipv6';
import { AddressError } from '../src/address-error';
import { v6 } from '../src/ip-address';

const { expect } = chai;
const should = chai.should();

// A convenience function to convert a list of IPv6 address notations
// to Address6 instances
function notationsToAddresseses(notations: string[]): Address6[] {
  return notations.map((notation) => new Address6(notation));
}

describe('v6', () => {
  describe('An invalid address', () => {
    it('is invalid', () => {
      should.Throw(() => new Address6('a:abcde::'));
      should.equal(Address6.isValid('a:abcde::'), false);
    });
  });

  describe('input length', () => {
    // Six four-digit groups, six colons, and a dotted quad: the longest
    // well-formed address is 45 characters, and CPython's ipaddress module
    // draws the same line. Anything longer is rejected before the parser
    // builds a diagnostic, since the bad-character diagnostic wraps every
    // offending character in a span and an unbounded input made that
    // allocation unbounded too.
    const longest = 'ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255';

    it('accepts the longest well-formed address, with a suffix and a zone', () => {
      longest.length.should.equal(45);

      should.equal(Address6.isValid(longest), true);
      should.equal(Address6.isValid(`${longest}/128`), true);
      should.equal(Address6.isValid(`${longest}%eth0`), true);
      should.equal(Address6.isValid(`${longest}/128%eth0`), true);
      should.equal(Address6.isValid(`2001:db8::1%${'x'.repeat(100)}`), true);
    });

    it('takes a zone from the first % and rejects a line terminator in it', () => {
      new Address6('fe80::1%a%b').zone.should.equal('%a%b');
      new Address6('fe80::1%').zone.should.equal('%');

      for (const terminator of [
        '\n',
        '\r',
        String.fromCharCode(0x2028),
        String.fromCharCode(0x2029),
      ]) {
        should.equal(Address6.isValid(`fe80::1%eth0${terminator}`), false);
        should.equal(Address6.isValid(`fe80::1%a${terminator}b%c`), false);
      }
    });

    it('rejects a longer address without building a diagnostic', () => {
      const inputs = [
        'f'.repeat(46),
        `${'f'.repeat(46)}/64`,
        '!'.repeat(1 << 20),
        // A line terminator keeps a `%` from starting a zone, so every one of
        // these is a candidate zone start that fails.
        `${'%'.repeat(1 << 17)}\n`,
      ];

      for (const input of inputs) {
        should.equal(Address6.isValid(input), false);
        should.Throw(() => new Address6(input), AddressError, /at most 45 characters/);

        try {
          // eslint-disable-next-line no-new
          new Address6(input);
        } catch (e) {
          should.equal((e as AddressError).parseMessage, undefined);
          (e as AddressError).message.length.should.be.below(100);
        }
      }
    });
  });

  describe('non-ASCII digits', () => {
    // The WHATWG URL parser maps fullwidth characters to ASCII, so a parser
    // that read them as hex or decimal would agree with it on the address
    // while a raw string comparison disagreed: the shape of Node's
    // CVE-2026-105483 TLS hostname bypass. Every entry point rejects them.
    const fullwidth = (s: string) =>
      s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
    const digitsFrom = (zero: number) => (s: string) =>
      s.replace(/[0-9]/g, (d) => String.fromCharCode(zero + Number(d)));

    // Each ASCII input parses, so a rejected variant is rejected for its
    // Unicode, not for its shape. The zone is left out of the per-character
    // swaps because it is opaque text (see the test below).
    const inputs = ['::1', '2001:db8::1', '2001:db8::/32', '::ffff:127.0.0.1', 'fe80::1%eth0'];

    const variantsOf = (s: string) => {
      const zoneStart = s.indexOf('%');
      const end = zoneStart === -1 ? s.length : zoneStart;
      const variants = [
        fullwidth(s),
        // Arabic-Indic and Devanagari digits
        digitsFrom(0x0660)(s.slice(0, end)) + s.slice(end),
        digitsFrom(0x0966)(s.slice(0, end)) + s.slice(end),
      ];

      // `%` itself is swapped: a fullwidth `％` must not start a zone
      for (let i = 0; i <= Math.min(end, s.length - 1); i++) {
        variants.push(s.slice(0, i) + fullwidth(s[i]) + s.slice(i + 1));
      }

      return variants.filter((variant) => variant !== s);
    };

    it('rejects them in an address, subnet, or embedded IPv4 address', () => {
      for (const input of inputs) {
        should.equal(Address6.isValid(input), true);

        for (const variant of variantsOf(input)) {
          should.equal(Address6.isValid(variant), false, variant);
          should.Throw(() => new Address6(variant), AddressError);
        }
      }
    });

    it('rejects them in a URL host or port', () => {
      Address6.fromURL('http://[2001:db8::1]:80/').port!.should.equal(80);

      for (const url of [
        `http://[${fullwidth('2001:db8::1')}]/`,
        `http://[2001:db8::${fullwidth('1')}]:80/`,
        `http://[2001:db8::1]:${fullwidth('80')}/`,
        `http://[2001:db8::1]:8${fullwidth('0')}/`,
        `http://${fullwidth('2001:db8::1')}/`,
      ]) {
        should.equal(Address6.fromURL(url).address, null, url);
      }
    });

    it('rejects them in arpa and IPv4 forms', () => {
      const arpa = '1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa.';
      Address6.fromArpa(arpa).correctForm().should.equal('2001:db8::1');
      should.Throw(() => Address6.fromArpa(fullwidth('1') + arpa.slice(1)), AddressError);

      Address6.fromAddress4('127.0.0.1').correctForm().should.equal('::ffff:7f00:1');
      should.Throw(() => Address6.fromAddress4(fullwidth('127.0.0.1')), AddressError);
      should.Throw(() => Address6.fromAddress4(`127.0.0.${fullwidth('1')}`), AddressError);

      Address6.fromAddress4Nat64('192.0.2.1').correctForm().should.equal('64:ff9b::c000:201');
      should.Throw(() => Address6.fromAddress4Nat64(`192.0.2.${fullwidth('1')}`), AddressError);
      should.Throw(() => Address6.fromAddress4Nat64('192.0.2.1', fullwidth('64:ff9b::/96')));
      should.Throw(() => Address6.fromAddress4Nat64('192.0.2.1', `64:ff9b::/9${fullwidth('6')}`));
    });

    it('rejects them in mask and wildcard forms', () => {
      Address6.fromAddressAndMask('fe80::1', 'ffff:ffff:ffff:ffff::').subnet.should.equal('/64');
      should.Throw(() =>
        Address6.fromAddressAndMask(fullwidth('fe80::1'), 'ffff:ffff:ffff:ffff::'),
      );
      should.Throw(() =>
        Address6.fromAddressAndMask('fe80::1', fullwidth('ffff:ffff:ffff:ffff::')),
      );

      const wildcardMask = '::ffff:ffff:ffff:ffff';
      Address6.fromAddressAndWildcardMask('fe80::1', wildcardMask).subnet.should.equal('/64');
      should.Throw(() => Address6.fromAddressAndWildcardMask(fullwidth('fe80::1'), wildcardMask));
      should.Throw(() => Address6.fromAddressAndWildcardMask('fe80::1', fullwidth(wildcardMask)));

      Address6.fromWildcard('2001:db8::*').subnet.should.equal('/112');
      should.Throw(() => Address6.fromWildcard(`2001:db${fullwidth('8')}::*`), AddressError);
      should.Throw(() => Address6.fromWildcard(`2001:db8::${fullwidth('*')}`), AddressError);
      should.Throw(() => Address6.fromWildcard(`2001:db8${fullwidth('::')}*`), AddressError);
    });

    it('keeps them in a zone as opaque text', () => {
      const address = new Address6(`fe80::1%eth${fullwidth('0')}`);

      address.zone.should.equal(`%eth${fullwidth('0')}`);
      address.correctForm().should.equal('fe80::1');
    });
  });

  describe('a fully ellided /0 address', () => {
    const topic = new Address6('::/0');

    it('gets the correct reverse from', () => {
      topic.reverseForm({ omitSuffix: true }).should.equal('');
      topic.reverseForm().should.equal('ip6.arpa.');
    });
  });

  describe('An address with an unknown scope', () => {
    const topic = new Address6('ff03::1');

    it('should return Unknown scope', () => {
      topic.getScope().should.equal('Unknown');
    });
  });

  describe('getScope', () => {
    it('returns the multicast scope nibble for multicast addresses', () => {
      new Address6('ff01::1').getScope().should.equal('Interface local');
      new Address6('ff02::1').getScope().should.equal('Link local');
      new Address6('ff04::1').getScope().should.equal('Admin local');
      new Address6('ff05::2').getScope().should.equal('Site local');
      new Address6('ff08::1').getScope().should.equal('Organization local');
      new Address6('ff0e::1').getScope().should.equal('Global');
    });

    it('returns Link local for fe80::/10 (issue #122)', () => {
      new Address6('fe80::2ff:33ff:feaa:bbcc').getScope().should.equal('Link local');
    });

    it('does not return Link local for 2002::/16 (issue #122)', () => {
      new Address6('2002::').getScope().should.equal('Global');
    });

    it('returns Link local for the loopback address (RFC 4291 §2.5.3)', () => {
      new Address6('::1').getScope().should.equal('Link local');
    });

    it('returns Global for ULA, documentation, 6to4, and ordinary unicast', () => {
      new Address6('fd12:3456:789a::1').getScope().should.equal('Global');
      new Address6('2001:db8::1').getScope().should.equal('Global');
      new Address6('2002:c0a8:1::').getScope().should.equal('Global');
      new Address6('2620:0:2d0:200::7').getScope().should.equal('Global');
    });

    it('returns Unknown for the unspecified address', () => {
      new Address6('::').getScope().should.equal('Unknown');
    });
  });

  describe('getType', () => {
    it('classifies ULA addresses as Unique local', () => {
      new Address6('fc00::').getType().should.equal('Unique local');
      new Address6('fd12:3456:789a::1').getType().should.equal('Unique local');
    });

    it('classifies 2002::/16 as 6to4', () => {
      new Address6('2002:c0a8:1::').getType().should.equal('6to4');
    });

    it('classifies 2001:db8::/32 as Documentation', () => {
      new Address6('2001:db8::1').getType().should.equal('Documentation');
    });

    it('classifies the well-known NAT64 prefix', () => {
      new Address6('64:ff9b::c000:221').getType().should.equal('NAT64 (well-known)');
    });

    it('classifies the local-use NAT64 prefix', () => {
      new Address6('64:ff9b:1::1').getType().should.equal('NAT64 (local-use)');
    });
  });

  describe('isMulticast', () => {
    it('returns true for any multicast address, including specific subtypes', () => {
      ['ff00::', 'ff01::1', 'ff02::1', 'ff05::2', 'ff0e::1'].forEach((notation) => {
        new Address6(notation).isMulticast().should.equal(true);
      });
    });

    it('returns false for non-multicast addresses', () => {
      ['::', '::1', '2001:db8::1', 'fe80::1', 'fd00::1'].forEach((notation) => {
        new Address6(notation).isMulticast().should.equal(false);
      });
    });
  });

  describe('A link local address', () => {
    const topic = new Address6('fe80::baf6:b1ff:fe15:4885');

    it('gets the correct type', () => {
      topic.getType().should.equal('Link-local unicast');

      topic.isTeredo().should.equal(false);
      topic.isLoopback().should.equal(false);
      topic.isMulticast().should.equal(false);
      topic.isLinkLocal().should.equal(true);
    });
  });

  describe('A correct address', () => {
    const topic = new Address6('a:b:c:d:e:f:0:1/64');

    it('contains no uppercase letters', () => {
      /[A-Z]/.test(topic.address).should.equal(false);
    });

    it('validates as correct', () => {
      topic.isCorrect().should.equal(true);

      should.equal(topic.correctForm(), 'a:b:c:d:e:f:0:1');
      should.equal(Address6.isValid('a:b:c:d:e:f:0:1'), true);
    });

    it('converts to and from a signed byte array', () => {
      const bytes = topic.toByteArray();
      const address = Address6.fromByteArray(bytes);

      address.correctForm().should.equal(topic.correctForm());
    });

    it('converts to and from an unsigned byte array', () => {
      const unsignedBytes = topic.toUnsignedByteArray();
      const address = Address6.fromUnsignedByteArray(unsignedBytes);

      address.correctForm().should.equal(topic.correctForm());
    });

    it('gets the correct type', () => {
      topic.getType().should.equal('Reserved');

      topic.isTeredo().should.equal(false);
      topic.isLoopback().should.equal(false);
      topic.isMulticast().should.equal(false);
      topic.isLinkLocal().should.equal(false);
    });

    it('gets the correct reverse from', () => {
      topic.reverseForm({ omitSuffix: true }).should.equal('d.0.0.0.c.0.0.0.b.0.0.0.a.0.0.0');

      topic.reverseForm().should.equal('d.0.0.0.c.0.0.0.b.0.0.0.a.0.0.0.ip6.arpa.');
    });

    it('gets the correct scope', () => {
      topic.getScope().should.equal('Global');
    });

    it('gets the correct is6to4 information', () => {
      topic.is6to4().should.equal(false);
    });

    it('gets the correct microsoft transcription', () => {
      topic.microsoftTranscription().should.equal('a-b-c-d-e-f-0-1.ipv6-literal.net');
    });

    it('has correct bit information', () => {
      topic
        .getBitsPastSubnet()
        .should.equal('0000000000001110000000000000111100000000000000000000000000000001');

      topic.getBitsBase16(0, 64).should.equal('000a000b000c000d');

      topic.getBitsBase16(0, 128).should.equal('000a000b000c000d000e000f00000001');

      should.Throw(() => topic.getBitsBase16(0, 127));

      topic
        .binaryZeroPad()
        .should.equal(
          '0000000000001010000000000000101100000000000011000000000000001101' +
            '0000000000001110000000000000111100000000000000000000000000000001',
        );
    });
  });

  describe('An address with a subnet', () => {
    const topic = new Address6('ffff::/64');

    it('is contained by an identical address with an identical subnet', () => {
      const same = new Address6('ffff::/64');

      topic.isInSubnet(same).should.equal(true);
    });

    it('has a correct start address', () => {
      should.equal(topic.startAddress().correctForm(), 'ffff::');
    });

    it('has a correct start address hosts only', () => {
      should.equal(topic.startAddressExclusive().correctForm(), 'ffff::1');
    });

    it('has a correct end address', () => {
      should.equal(topic.endAddress().correctForm(), 'ffff::ffff:ffff:ffff:ffff');
    });

    it('has a correct end address hosts only', () => {
      should.equal(topic.endAddressExclusive().correctForm(), 'ffff::ffff:ffff:ffff:fffe');
    });

    it('has a correct subnet mask address', () => {
      should.equal(topic.subnetMaskAddress().correctForm(), 'ffff:ffff:ffff:ffff::');
    });

    it('calculates and formats the subnet size', () => {
      topic.possibleSubnets().should.equal('18,446,744,073,709,551,616');
      topic.possibleSubnets(128).should.equal('18,446,744,073,709,551,616');
      topic.possibleSubnets(96).should.equal('4,294,967,296');
      topic.possibleSubnets(65).should.equal('2');
      topic.possibleSubnets(64).should.equal('1');
      topic.possibleSubnets(63).should.equal('0');
      topic.possibleSubnets(0).should.equal('0');
    });
  });

  describe('Small subnets', () => {
    const topic = new Address6('ffff::/64');

    it('is contained by larger subnets', () => {
      for (let i = 63; i > 0; i--) {
        const larger = new Address6(`ffff::/${i}`);

        topic.isInSubnet(larger).should.equal(true);
      }
    });
  });

  describe('Large subnets', () => {
    const topic = new Address6('ffff::/8');

    it('is not contained by smaller subnets', () => {
      for (let i = 9; i <= 128; i++) {
        const smaller = new Address6(`ffff::/${i}`);

        topic.isInSubnet(smaller).should.equal(false);
      }
    });
  });

  describe('A canonical address', () => {
    const topic = new Address6('000a:0000:0000:0000:0000:0000:0000:000b');

    it('is 39 characters long', () => {
      should.equal(topic.address.length, 39);
    });

    it('validates as canonical', () => {
      topic.isCanonical().should.equal(true);

      should.equal(topic.canonicalForm(), '000a:0000:0000:0000:0000:0000:0000:000b');
    });
  });

  describe('A v4-in-v6 address', () => {
    const topic = new Address6('::192.168.0.1');

    it('is v4', () => {
      topic.is4().should.equal(true);
    });
  });

  describe('An address with a subnet', () => {
    const topic = new Address6('a:b::/48');

    it('parses the subnet', () => {
      should.equal(topic.subnet, '/48');
    });

    it('is in its own subnet', () => {
      topic.isInSubnet(new Address6('a:b::/48')).should.equal(true);
    });

    it('is not in another subnet', () => {
      topic.isInSubnet(new Address6('a:c::/48')).should.equal(false);
    });
  });

  describe('An address with a zone', () => {
    const topic = new Address6('a::b%abcdefg');

    it('parses the zone', () => {
      should.equal(topic.zone, '%abcdefg');
    });
  });

  describe('group() with a zone containing HTML characters', () => {
    const payload = 'fe80::1%<b>';
    const topic = new Address6(payload);

    it('stores the raw zone on the instance', () => {
      should.equal(topic.zone, '%<b>');
    });

    it('does not include the zone in the grouped HTML output', () => {
      const html = topic.group();
      html.should.not.include('<b>');
    });

    it('does not include the zone in the non-elided grouped HTML output', () => {
      const nonElided = new Address6('a:b:c:d:1:2:3:4%<b>');
      const html = nonElided.group();
      html.should.not.include('<b>');
    });
  });

  describe('link() with options containing HTML characters', () => {
    const topic = new Address6('2001:db8::1');

    it('escapes the className', () => {
      const html = topic.link({ className: 'a"b' });
      html.should.include('class="a&quot;b"');
    });

    it('escapes the prefix', () => {
      const html = topic.link({ prefix: 'a"b' });
      html.should.include('href="a&quot;b');
    });
  });

  describe('parse4in6 leading-zero error', () => {
    it('highlights the offending IPv4 octet in parseMessage', () => {
      try {
        // eslint-disable-next-line no-new
        new Address6('::ffff:10.0.01.1');
        throw new Error('expected Address6 constructor to throw');
      } catch (e) {
        (e as any).parseMessage.should.include('<span class="parse-error">0</span>');
        (e as any).parseMessage.should.include('::ffff:');
      }
    });

    it('escapes HTML characters in the prefix', () => {
      try {
        // eslint-disable-next-line no-new
        new Address6('<b>:10.0.01.1');
        throw new Error('expected Address6 constructor to throw');
      } catch (e) {
        const { parseMessage } = e as any;
        parseMessage.should.not.include('<b>');
        parseMessage.should.include('&lt;b&gt;');
      }
    });
  });

  describe('bad-character error', () => {
    it('highlights each offending character in parseMessage', () => {
      try {
        // eslint-disable-next-line no-new
        new Address6('2001:db8::g1');
        throw new Error('expected Address6 constructor to throw');
      } catch (e) {
        (e as any).parseMessage.should.equal('2001:db8::<span class="parse-error">g</span>1');
      }
    });

    it('escapes HTML characters in the highlighted characters', () => {
      try {
        // eslint-disable-next-line no-new
        new Address6(`<>&"'::1`);
        throw new Error('expected Address6 constructor to throw');
      } catch (e) {
        (e as any).parseMessage.should.equal(
          [
            '<span class="parse-error">&lt;</span>',
            '<span class="parse-error">&gt;</span>',
            '<span class="parse-error">&amp;</span>',
            '<span class="parse-error">&quot;</span>',
            '<span class="parse-error">&#39;</span>',
            '::1',
          ].join(''),
        );
      }
    });
  });

  describe('A teredo address', () => {
    const topic = new Address6('2001:0000:ce49:7601:e866:efff:62c3:fffe');

    it('validates as Teredo', () => {
      topic.isTeredo().should.equal(true);
    });

    it('gets the Teredo type', () => {
      topic.getType().should.equal('Teredo');
      new Address6('2001::1').getType().should.equal('Teredo');
      new Address6('2001:1::1').getType().should.equal('Global unicast');
    });

    it('contains valid Teredo information', () => {
      const teredo = topic.inspectTeredo();

      should.equal(teredo.prefix, '2001:0000');
      should.equal(teredo.server4, '206.73.118.1');
      should.equal(teredo.flags, '1110100001100110');
      should.equal(teredo.udpPort, '4096');
      should.equal(teredo.client4, '157.60.0.1');
      should.equal(teredo.coneNat, true);

      should.equal(teredo.microsoft.reserved, true);
      should.equal(teredo.microsoft.universalLocal, false);
      should.equal(teredo.microsoft.groupIndividual, false);
      should.equal(teredo.microsoft.nonce, '2662');
    });

    it('reads each Teredo flag from its own bit', () => {
      const cone = new Address6('2001:0:4136:e378:8000:63bf:3fff:fdd2').inspectTeredo();

      should.equal(cone.coneNat, true);
      should.equal(cone.microsoft.reserved, false);

      const reserved = new Address6('2001:0:4136:e378:4000:63bf:3fff:fdd2').inspectTeredo();

      should.equal(reserved.coneNat, false);
      should.equal(reserved.microsoft.reserved, true);

      const universalLocal = new Address6('2001:0:4136:e378:0200:63bf:3fff:fdd2').inspectTeredo();

      should.equal(universalLocal.microsoft.universalLocal, true);
      should.equal(universalLocal.microsoft.groupIndividual, false);

      const groupIndividual = new Address6('2001:0:4136:e378:0100:63bf:3fff:fdd2').inspectTeredo();

      should.equal(groupIndividual.microsoft.universalLocal, false);
      should.equal(groupIndividual.microsoft.groupIndividual, true);
    });

    // Published addresses, each decoded against the flag layout in RFC 5991
    // section 3.1: "CRAAAAUG AAAAAAAA", most significant bit first
    it('decodes the Wikipedia cone NAT example', () => {
      // https://en.wikipedia.org/wiki/Teredo_tunneling
      const teredo = new Address6('2001:0000:4136:e378:8000:63bf:3fff:fdd2').inspectTeredo();

      should.equal(teredo.prefix, '2001:0000');
      should.equal(teredo.server4, '65.54.227.120');
      should.equal(teredo.client4, '192.0.2.45');
      should.equal(teredo.udpPort, '40000');
      should.equal(teredo.flags, '1000000000000000');
      should.equal(teredo.coneNat, true);

      should.equal(teredo.microsoft.reserved, false);
      should.equal(teredo.microsoft.universalLocal, false);
      should.equal(teredo.microsoft.groupIndividual, false);
      should.equal(teredo.microsoft.nonce, '0');
    });

    it('decodes the Black Hat 2007 cone NAT example', () => {
      // Hoagland, "The Teredo Protocol: Tunneling Past Network Security and
      // Other Security Implications", Black Hat USA 2007
      const teredo = new Address6('2001::4136:E37E:8000:EEFB:3FFF:DD59').inspectTeredo();

      should.equal(teredo.prefix, '2001:0000');
      should.equal(teredo.server4, '65.54.227.126');
      should.equal(teredo.client4, '192.0.34.166');
      should.equal(teredo.udpPort, '4356');
      should.equal(teredo.flags, '1000000000000000');
      should.equal(teredo.coneNat, true);

      should.equal(teredo.microsoft.reserved, false);
      should.equal(teredo.microsoft.universalLocal, false);
      should.equal(teredo.microsoft.groupIndividual, false);
      should.equal(teredo.microsoft.nonce, '0');
    });

    it('decodes a Windows client address with RFC 5991 random flags', () => {
      // ipconfig output posted to https://forums.overclockers.co.uk/threads/teredo.18711529/
      // The reserved bit is clear while the bit beside it is set.
      const teredo = new Address6('2001:0:9d38:6abd:286b:145e:ade5:1579').inspectTeredo();

      should.equal(teredo.prefix, '2001:0000');
      should.equal(teredo.server4, '157.56.106.189');
      should.equal(teredo.client4, '82.26.234.134');
      should.equal(teredo.udpPort, '60321');
      should.equal(teredo.flags, '0010100001101011');
      should.equal(teredo.coneNat, false);

      should.equal(teredo.microsoft.reserved, false);
      should.equal(teredo.microsoft.universalLocal, false);
      should.equal(teredo.microsoft.groupIndividual, false);
      should.equal(teredo.microsoft.nonce, '2667');
    });

    it('decodes a second Windows client address with RFC 5991 random flags', () => {
      // ipconfig output posted to
      // https://learn.microsoft.com/en-us/answers/questions/4373830/teredo-tunneling-pseudo-interface-how-to-reinstall
      const teredo = new Address6('2001:0:284a:364:140a:f1d6:d204:199d').inspectTeredo();

      should.equal(teredo.prefix, '2001:0000');
      should.equal(teredo.server4, '40.74.3.100');
      should.equal(teredo.client4, '45.251.230.98');
      should.equal(teredo.udpPort, '3625');
      should.equal(teredo.flags, '0001010000001010');
      should.equal(teredo.coneNat, false);

      should.equal(teredo.microsoft.reserved, false);
      should.equal(teredo.microsoft.universalLocal, false);
      should.equal(teredo.microsoft.groupIndividual, false);
      should.equal(teredo.microsoft.nonce, '1290');
    });
  });

  describe('A 6to4 address', () => {
    const topic = new Address6('2002:ce49:7601:1:2de:adff:febe:eeef');

    it('validates as 6to4', () => {
      topic.is6to4().should.equal(true);
    });

    it('contains valid 6to4 information', () => {
      const sixToFourProperties = topic.inspect6to4();

      should.equal(sixToFourProperties.prefix, '2002');
      should.equal(sixToFourProperties.gateway, '206.73.118.1');
    });
  });

  describe('Internal assertions', () => {
    it('should throw when group() is called with corrupted elidedGroups', () => {
      const topic = new Address6('2001:db8::1');
      (topic as any).elidedGroups = undefined;
      should.Throw(() => topic.group(), 'Assertion failed.');
    });
  });

  describe('to6to4 on a non-v4 address', () => {
    const topic = new Address6('2001:db8::1');

    it('should return null', () => {
      expect(topic.to6to4()).to.equal(null);
    });
  });

  describe('NAT64 (RFC 6052)', () => {
    // Test vectors from RFC 6052 §2.4 (IPv4 192.0.2.33 across all prefix lengths).
    const cases: Array<{ pl: number; prefix: string; encoded: string }> = [
      { pl: 32, prefix: '2001:db8::/32', encoded: '2001:db8:c000:221::' },
      { pl: 40, prefix: '2001:db8:100::/40', encoded: '2001:db8:1c0:2:21::' },
      { pl: 48, prefix: '2001:db8:122::/48', encoded: '2001:db8:122:c000:2:2100::' },
      { pl: 56, prefix: '2001:db8:122:300::/56', encoded: '2001:db8:122:3c0:0:221::' },
      { pl: 64, prefix: '2001:db8:122:344::/64', encoded: '2001:db8:122:344:c0:2:2100:0' },
      { pl: 96, prefix: '2001:db8:122:344::/96', encoded: '2001:db8:122:344::c000:221' },
    ];

    cases.forEach(({ pl, prefix, encoded }) => {
      it(`encodes 192.0.2.33 with a /${pl} prefix`, () => {
        Address6.fromAddress4Nat64('192.0.2.33', prefix).correctForm().should.equal(encoded);
      });

      it(`decodes ${encoded} with a /${pl} prefix`, () => {
        const v4 = new Address6(encoded).toAddress4Nat64(prefix);
        should.exist(v4);
        v4!.correctForm().should.equal('192.0.2.33');
      });
    });

    it('uses the well-known prefix 64:ff9b::/96 by default', () => {
      Address6.fromAddress4Nat64('192.0.2.33').correctForm().should.equal('64:ff9b::c000:221');
      new Address6('64:ff9b::c000:221')
        .toAddress4Nat64()!
        .correctForm()
        .should.equal('192.0.2.33');
    });

    it('encodes the example from issue #72', () => {
      Address6.fromAddress4Nat64('127.0.0.1').correctForm().should.equal('64:ff9b::7f00:1');
    });

    it('returns null when decoding an address outside the prefix', () => {
      expect(new Address6('2001:db8::1').toAddress4Nat64()).to.equal(null);
    });

    it('throws on an invalid prefix length', () => {
      should.Throw(() => Address6.fromAddress4Nat64('192.0.2.33', '2001:db8::/80'));
      should.Throw(() => new Address6('64:ff9b::1').toAddress4Nat64('2001:db8::/80'));
    });
  });

  describe('A different notation of the same address', () => {
    const addresses = notationsToAddresseses([
      '2001:db8:0:0:1:0:0:1/128',
      '2001:db8:0:0:1:0:0:1/128%eth0',
      '2001:db8:0:0:1:0:0:1%eth0',
      '2001:db8:0:0:1:0:0:1',
      '2001:0db8:0:0:1:0:0:1',
      '2001:db8::1:0:0:1',
      '2001:db8::0:1:0:0:1',
      '2001:0db8::1:0:0:1',
      '2001:db8:0:0:1::1',
      '2001:db8:0000:0:1::1',
      '2001:DB8:0:0:1::1',
    ]);

    it('is parsed to the same result', () => {
      addresses.forEach((topic) => {
        should.equal(topic.correctForm(), '2001:db8::1:0:0:1');
        should.equal(topic.canonicalForm(), '2001:0db8:0000:0000:0001:0000:0000:0001');
        should.equal(topic.to4in6(), '2001:db8::1:0:0.0.0.1');
        should.equal(topic.decimal(), '08193:03512:00000:00000:00001:00000:00000:00001');
        should.equal(
          topic.binaryZeroPad(),
          '0010000000000001000011011011100000000000000000000000000000000000' +
            '0000000000000001000000000000000000000000000000000000000000000001',
        );
      });
    });
  });

  describe('to4in6', () => {
    it('should produce a valid 4in6 address', () => {
      const topic1 = new Address6('1:2:3:4:5:6:7:8');
      const topic2 = new Address6('1:2:3:4::7:8');

      topic1.to4in6().should.equal('1:2:3:4:5:6:0.7.0.8');
      topic2.to4in6().should.equal('1:2:3:4::0.7.0.8');
    });
  });

  describe('Address from an IPv4 address', () => {
    const obj = Address6.fromAddress4('192.168.0.1/30');

    it('should parse correctly', () => {
      expect(obj.correctForm()).to.equal('::ffff:c0a8:1');
      expect(obj.to4in6()).to.equal('::ffff:192.168.0.1');
      expect(obj.subnetMask).to.equal(126);
    });

    it('should generate a 6to4 address', () => {
      expect(obj.to6to4()?.correctForm()).to.equal('2002:c0a8:1::');
    });

    it('should generate a v4 address', () => {
      expect(obj.to4().correctForm()).to.equal('192.168.0.1');
    });

    it('preserves the subnet on the embedded address4', () => {
      expect(obj.address4?.subnetMask).to.equal(30);
      expect(obj.address4?.subnet).to.equal('/30');
    });

    it('round-trips the subnet through to4()', () => {
      const v4 = obj.to4();

      expect(v4.subnetMask).to.equal(30);
      expect(v4.subnet).to.equal('/30');
    });
  });

  describe('to4() subnet derivation', () => {
    it('derives /24 from a /120 v4-mapped address', () => {
      const mapped = Address6.fromAddress4('192.168.0.1/24');

      expect(mapped.subnetMask).to.equal(120);
      expect(mapped.to4().subnetMask).to.equal(24);
      expect(mapped.to4().subnet).to.equal('/24');
    });

    it('keeps /32 for an unprefixed v4-mapped address', () => {
      expect(new Address6('::ffff:192.168.0.1').to4().subnetMask).to.equal(32);
    });

    it('keeps /32 when the v6 mask does not cover the v4 portion', () => {
      // /64 prefix covers none of the trailing 32 bits — degrade to host.
      expect(new Address6('::ffff:192.168.0.1/64').to4().subnetMask).to.equal(32);
    });
  });

  describe('Address given in ap6.arpa form', () => {
    const obj = Address6.fromArpa(
      'e.f.f.f.3.c.2.6.f.f.f.e.6.6.8.e.1.0.6.7.9.4.e.c.0.0.0.0.1.0.0.2.ip6.arpa.',
    );

    it('should return an Address6 object', () => {
      expect(obj instanceof Address6).to.equal(true);
    });

    it('should generate a valid v6 address', () => {
      expect(obj.correctForm()).to.equal('2001:0:ce49:7601:e866:efff:62c3:fffe');
    });

    it('should fail with more than 32 nibbles', () => {
      should.Throw(() =>
        Address6.fromArpa(
          '0.e.f.f.f.3.c.2.6.f.f.f.e.6.6.8.e.1.0.6.7.9.4.e.c.0.0.0.0.1.0.0.2.ip6.arpa.',
        ),
      );
    });
  });

  describe('Address inside a URL or inside a URL with a port', () => {
    it('should work with a host address', () => {
      const obj = Address6.fromURL('2001:db8::5');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(null);
    });

    it('should fail with an invalid URL', () => {
      const obj = Address6.fromURL('http://zombo/foo');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should work with a basic URL', () => {
      const obj = Address6.fromURL('http://2001:db8::5/foo');

      expect(obj.address?.address).equal('2001:db8::5');
      expect(obj.port).to.equal(null);
    });

    it('should work with a basic URL enclosed in brackets', () => {
      const obj = Address6.fromURL('http://[2001:db8::5]/foo');

      expect(obj.address?.address).equal('2001:db8::5');
      expect(obj.port).to.equal(null);
    });

    it('should work with a URL with a port', () => {
      const obj = Address6.fromURL('http://[2001:db8::5]:80/foo');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(80);
    });

    it('should work with the highest valid port number', () => {
      const obj = Address6.fromURL('http://[2001:db8::5]:65535/foo');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(65535);
    });

    it('should parse the address but fail with a port number one past the valid range', () => {
      const obj = Address6.fromURL('http://[2001:db8::5]:65536/foo');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(null);
    });

    it('should work with a address with a port', () => {
      const obj = Address6.fromURL('[2001:db8::5]:80');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(80);
    });

    it('should parse the address but fail with an out of range port', () => {
      const obj = Address6.fromURL('[2001:db8::5]:65536');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(null);
    });

    it('should parse the address but fail with an invalid port', () => {
      const obj = Address6.fromURL('[2001:db8::5]:65537');

      expect(obj.address?.address).to.equal('2001:db8::5');
      expect(obj.port).to.equal(null);
    });

    it('should fail with an invalid address and not return a port', () => {
      const obj = Address6.fromURL('[2001:db8:z:5]:65536');

      expect(obj.error).to.equal('failed to parse address with port');
      expect(obj.port).to.equal(null);
    });

    it('should reject trailing junk in a bracketed URL (#158)', () => {
      const obj = Address6.fromURL('http://[1234:5678::abcdxyz]');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should reject trailing junk in an unbracketed URL (#158)', () => {
      const obj = Address6.fromURL('http://1234:5678::abcdxyz');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should reject trailing junk in a bracketed URL with a port', () => {
      const obj = Address6.fromURL('http://[1234:5678::abcdxyz]:80');

      expect(obj.error).to.equal('failed to parse address with port');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should accept v4-in-v6 addresses in URLs', () => {
      const obj = Address6.fromURL('http://[::ffff:192.168.1.1]/foo');

      expect(obj.address?.address).to.equal('::ffff:192.168.1.1');
      expect(obj.port).to.equal(null);
    });

    it('should accept v4-in-v6 addresses in URLs with a port', () => {
      const obj = Address6.fromURL('http://[::ffff:192.168.1.1]:8080/foo');

      expect(obj.address?.address).to.equal('::ffff:192.168.1.1');
      expect(obj.port).to.equal(8080);
    });

    it('should fail gracefully for an IPv4 host', () => {
      const obj = Address6.fromURL('http://127.0.0.1/admin');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should fail gracefully for a bracketed IPv4 host with a port', () => {
      const obj = Address6.fromURL('http://[169.254.169.254]:8080/latest');

      expect(obj.error).to.equal('failed to parse address with port');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should fail gracefully for a bare IPv4 address', () => {
      const obj = Address6.fromURL('0.0.0.0');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should fail gracefully for too many colons', () => {
      const obj = Address6.fromURL('http://[:::]/foo');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should fail gracefully for too many groups', () => {
      const obj = Address6.fromURL('http://[1:2:3:4:5:6:7:8:9]:80/foo');

      expect(obj.error).to.equal('failed to parse address with port');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should fail gracefully for out of range v4-in-v6 octets', () => {
      const obj = Address6.fromURL('http://[::ffff:999.1.1.1]/foo');

      expect(obj.error).to.equal('failed to parse address from URL');
      expect(obj.address).to.equal(null);
      expect(obj.port).to.equal(null);
    });

    it('should never throw for a host matching the URL character class', () => {
      const hosts = [
        '1.2.3.4',
        '255.255.255.255',
        '[127.0.0.1]:65535',
        '.',
        '..',
        ':',
        '::::',
        'ffff',
        'abcdef',
        '1:2',
        '[::ffff:1.2.3.4.5]:80',
      ];

      hosts.forEach((host) => {
        expect(() => Address6.fromURL(`http://${host}/`), host).to.not.throw();
        expect(() => Address6.fromURL(host), host).to.not.throw();
      });
    });
  });

  describe('regularExpressionString', () => {
    it('should work without arguments (using defaults)', () => {
      const topic = new Address6('2001:db8::1');
      const re = topic.regularExpressionString();

      re.should.be.a('string');
      re.length.should.be.greaterThan(0);
    });

    it('should work with substringSearch=true', () => {
      const topic = new Address6('2001:db8::1');
      const re = topic.regularExpressionString(true);

      re.should.be.a('string');
      // substring search should not include boundary assertions
      re.should.not.include('(?=^|');
    });
  });

  describe('An address from a BigInt', () => {
    const topic = Address6.fromBigInt(BigInt('51923840109643282840007714694758401'));

    it('should parse correctly', () => {
      should.equal(topic.correctForm(), 'a:b:c:d:e:f:0:1');
    });

    it('should accept the boundary values 0 and 2**128 - 1', () => {
      should.equal(Address6.fromBigInt(0n).correctForm(), '::');
      should.equal(
        Address6.fromBigInt((1n << 128n) - 1n).correctForm(),
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      );
    });

    it('should reject negative values', () => {
      (() => Address6.fromBigInt(-1n)).should.throw(
        'IPv6 BigInt must be in the range 0 to 2**128 - 1',
      );
    });

    it('should reject values greater than 2**128 - 1', () => {
      (() => Address6.fromBigInt(1n << 128n)).should.throw(
        'IPv6 BigInt must be in the range 0 to 2**128 - 1',
      );
    });
  });

  describe('subnetMaskAddress', () => {
    it('returns :: for /0', () => {
      should.equal(new Address6('::/0').subnetMaskAddress().correctForm(), '::');
    });

    it('returns ffff:ffff:: for /32', () => {
      should.equal(new Address6('2001:db8::/32').subnetMaskAddress().correctForm(), 'ffff:ffff::');
    });

    it('returns ffff:ffff:ffff:ffff:: for /64', () => {
      should.equal(
        new Address6('2001:db8::/64').subnetMaskAddress().correctForm(),
        'ffff:ffff:ffff:ffff::',
      );
    });

    it('returns ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff for /128 (default)', () => {
      should.equal(
        new Address6('2001:db8::1').subnetMaskAddress().correctForm(),
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      );
    });
  });

  describe('fromAddressAndMask', () => {
    it('translates ffff:ffff:ffff:ffff:: to /64', () => {
      const topic = Address6.fromAddressAndMask('2001:db8::1', 'ffff:ffff:ffff:ffff::');
      topic.subnetMask.should.equal(64);
      topic.subnet.should.equal('/64');
      should.equal(topic.addressMinusSuffix, '2001:db8::1');
    });

    it('translates :: to /0', () => {
      Address6.fromAddressAndMask('2001:db8::1', '::').subnetMask.should.equal(0);
    });

    it('translates an all-ones mask to /128', () => {
      Address6.fromAddressAndMask(
        '2001:db8::1',
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      ).subnetMask.should.equal(128);
    });

    it('round-trips through subnetMaskAddress()', () => {
      const original = new Address6('2001:db8::/48');
      const mask = original.subnetMaskAddress().correctForm();
      Address6.fromAddressAndMask('2001:db8::', mask).subnetMask.should.equal(48);
    });

    it('rejects a non-contiguous mask', () => {
      (() => Address6.fromAddressAndMask('2001:db8::1', 'ffff::ffff')).should.throw(
        'Invalid subnet mask.',
      );
    });

    it('rejects an invalid mask address', () => {
      (() => Address6.fromAddressAndMask('2001:db8::1', 'not:an:address')).should.throw();
    });

    it('does not change isValid() behavior for mask-form input', () => {
      Address6.isValid('2001:db8::1/ffff:ffff:ffff:ffff::').should.equal(false);
    });
  });

  describe('wildcardMask', () => {
    it('returns ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff for /0', () => {
      should.equal(
        new Address6('::/0').wildcardMask().correctForm(),
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      );
    });

    it('returns ::ffff:ffff:ffff:ffff:ffff:ffff for /32', () => {
      should.equal(
        new Address6('2001:db8::/32').wildcardMask().correctForm(),
        '::ffff:ffff:ffff:ffff:ffff:ffff',
      );
    });

    it('returns ::ffff:ffff:ffff:ffff for /64', () => {
      should.equal(
        new Address6('2001:db8::/64').wildcardMask().correctForm(),
        '::ffff:ffff:ffff:ffff',
      );
    });

    it('returns :: for /128 (default)', () => {
      should.equal(new Address6('2001:db8::1').wildcardMask().correctForm(), '::');
    });

    it('is the inverse of subnetMaskAddress', () => {
      for (const i of [0, 16, 32, 48, 64, 80, 96, 112, 128]) {
        const topic = new Address6(`2001:db8::1/${i}`);
        const mask = topic.subnetMaskAddress().bigInt();
        const wildcard = topic.wildcardMask().bigInt();
        const allOnes = (BigInt(1) << BigInt(128)) - BigInt(1);
        (mask ^ wildcard).should.equal(allOnes);
      }
    });
  });

  describe('fromAddressAndWildcardMask', () => {
    it('translates ::ffff:ffff:ffff:ffff to /64', () => {
      const topic = Address6.fromAddressAndWildcardMask('2001:db8::1', '::ffff:ffff:ffff:ffff');
      topic.subnetMask.should.equal(64);
      topic.subnet.should.equal('/64');
    });

    it('translates :: to /128', () => {
      Address6.fromAddressAndWildcardMask('2001:db8::1', '::').subnetMask.should.equal(128);
    });

    it('translates an all-ones wildcard to /0', () => {
      Address6.fromAddressAndWildcardMask(
        '2001:db8::1',
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      ).subnetMask.should.equal(0);
    });

    it('round-trips through wildcardMask()', () => {
      const original = new Address6('2001:db8::/48');
      const wildcard = original.wildcardMask().correctForm();
      Address6.fromAddressAndWildcardMask('2001:db8::', wildcard).subnetMask.should.equal(48);
    });

    it('rejects a non-contiguous wildcard mask', () => {
      (() => Address6.fromAddressAndWildcardMask('2001:db8::1', 'ffff::ffff')).should.throw(
        'Invalid subnet mask.',
      );
    });
  });

  describe('networkForm', () => {
    it('returns ::/0 for /0', () => {
      should.equal(new Address6('2001:db8::1/0').networkForm(), '::/0');
    });

    it('returns 2001:db8::/32 for 2001:db8::1/32', () => {
      should.equal(new Address6('2001:db8::1/32').networkForm(), '2001:db8::/32');
    });

    it('returns 2001:db8::/64 for 2001:db8::abcd/64', () => {
      should.equal(new Address6('2001:db8::abcd/64').networkForm(), '2001:db8::/64');
    });

    it('returns the address itself with /128 when no subnet is given', () => {
      should.equal(new Address6('2001:db8::1').networkForm(), '2001:db8::1/128');
    });

    it('round-trips through the Address6 constructor', () => {
      const original = new Address6('2001:db8:abcd:ef01::1/48');
      const round = new Address6(original.networkForm());
      round.correctForm().should.equal('2001:db8:abcd::');
      round.subnetMask.should.equal(48);
    });
  });

  describe('fromWildcard', () => {
    it('parses 2001:db8:*:*:*:*:*:* as /32', () => {
      const topic = Address6.fromWildcard('2001:db8:*:*:*:*:*:*');
      topic.subnet.should.equal('/32');
      topic.startAddress().correctForm().should.equal('2001:db8::');
    });

    it('parses 2001:db8:1:2:3:4:5:* as /112', () => {
      Address6.fromWildcard('2001:db8:1:2:3:4:5:*').subnet.should.equal('/112');
    });

    it('parses 2001:db8::* as /112 (with `::` expansion)', () => {
      const topic = Address6.fromWildcard('2001:db8::*');
      topic.subnet.should.equal('/112');
      topic.startAddress().correctForm().should.equal('2001:db8::');
    });

    it('parses *:*:*:*:*:*:*:* as /0', () => {
      Address6.fromWildcard('*:*:*:*:*:*:*:*').subnet.should.equal('/0');
    });

    it('parses a no-wildcard address as /128', () => {
      const topic = Address6.fromWildcard('2001:db8::1');
      topic.subnet.should.equal('/128');
      topic.correctForm().should.equal('2001:db8::1');
    });

    it('rejects an interior wildcard', () => {
      (() => Address6.fromWildcard('*:db8:1:2:3:4:5:6')).should.throw(
        'Wildcard `*` must only appear in trailing groups',
      );
      (() => Address6.fromWildcard('2001:*:1:2:3:4:5:6')).should.throw(
        'Wildcard `*` must only appear in trailing groups',
      );
    });

    it('rejects a partial-group wildcard', () => {
      (() => Address6.fromWildcard('2001:db8:1:2:3:4:5:0*')).should.throw();
    });

    it('rejects a pattern with the wrong number of groups', () => {
      (() => Address6.fromWildcard('2001:db8:*:*:*:*:*')).should.throw(
        'Wildcard pattern must have 8 groups',
      );
    });

    it('rejects multiple `::`', () => {
      (() => Address6.fromWildcard('2001::db8::*')).should.throw(
        "Wildcard pattern cannot contain more than one '::'",
      );
    });

    it('rejects a CIDR suffix', () => {
      (() => Address6.fromWildcard('2001:db8:*:*:*:*:*:*/32')).should.throw(
        'Wildcard pattern must not include a zone or CIDR suffix',
      );
    });

    it('rejects a zone identifier', () => {
      (() => Address6.fromWildcard('fe80::*%eth0')).should.throw(
        'Wildcard pattern must not include a zone or CIDR suffix',
      );
    });
  });

  describe('HTML helpers', () => {
    describe('href', () => {
      const topic = new Address6('2001:4860:4001:803::1011');

      it('should generate a URL correctly', () => {
        topic.href().should.equal('http://[2001:4860:4001:803::1011]/');
        topic.href(8080).should.equal('http://[2001:4860:4001:803::1011]:8080/');
      });

      it('accepts both port boundaries and preserves decimal strings', () => {
        for (const port of [0, '0', '0080', 65535, '65535']) {
          topic.href(port).should.equal(`http://[2001:4860:4001:803::1011]:${port}/`);
        }
      });

      it('rejects invalid ports and extra URL or HTML content', () => {
        for (const port of [
          -1,
          65536,
          1.5,
          NaN,
          Infinity,
          '',
          '65536',
          '-1',
          '+80',
          '80.0',
          '1e2',
          '0x50',
          ' 80',
          '80\n',
          '８０',
          '80/path',
          '80"marker',
        ]) {
          should.Throw(() => topic.href(port), AddressError, /port/i, String(port));
        }
      });
    });

    describe('link', () => {
      const topic = new Address6('2001:4860:4001:803::1011');

      it('should generate an anchor correctly', () => {
        topic
          .link()
          .should.equal(
            '<a href="/#address=2001:4860:4001:803::1011">2001:4860:4001:803::1011</a>',
          );

        topic
          .link({ className: 'highlight', prefix: '/?address=' })
          .should.equal(
            '<a href="/?address=2001:4860:4001:803::1011" ' +
              'class="highlight">2001:4860:4001:803::1011</a>',
          );
      });

      it('should generate a v4inv6 anchor correctly', () => {
        const topic4 = new Address6('::ffff:c0a8:1');

        topic4
          .link({ v4: true })
          .should.equal('<a href="/#address=::ffff:192.168.0.1">::ffff:192.168.0.1</a>');
      });
    });

    describe('group', () => {
      it('should group a fully ellided address', () => {
        const topic = new Address6('::');

        topic
          .group()
          .should.equal(
            ':<span class="hover-group group-0 group-1 group-2 ' +
              'group-3 group-4 group-5 group-6 group-7"></span>:',
          );
      });

      it('should group an address with no ellision', () => {
        const topic = new Address6('a:b:c:d:1:2:3:4');

        topic
          .group()
          .should.equal(
            '<span class="hover-group group-0">a</span>:' +
              '<span class="hover-group group-1">b</span>:' +
              '<span class="hover-group group-2">c</span>:' +
              '<span class="hover-group group-3">d</span>:' +
              '<span class="hover-group group-4">1</span>:' +
              '<span class="hover-group group-5">2</span>:' +
              '<span class="hover-group group-6">3</span>:' +
              '<span class="hover-group group-7">4</span>',
          );
      });

      it('should group an ellided address', () => {
        const topic = new Address6('2001:4860:4001:803::1011');

        topic
          .group()
          .should.equal(
            '<span class="hover-group group-0">2001</span>:' +
              '<span class="hover-group group-1">4860</span>:' +
              '<span class="hover-group group-2">4001</span>:' +
              '<span class="hover-group group-3">803</span>:' +
              '<span class="hover-group group-4 group-5 ' +
              'group-6"></span>:' +
              '<span class="hover-group group-7">1011</span>',
          );
      });

      it('should group an IPv4 address', () => {
        const topic = new Address6('::ffff:192.168.0.1');

        topic.is4().should.equal(true);

        topic
          .group()
          .should.equal(
            ':<span class="hover-group group-0 group-1 group-2 group-3 group-4"></span>' +
              ':<span class="hover-group group-5">ffff</span>:' +
              '<span class="hover-group group-v4 group-6">192.168</span>.<span class="hover-group group-v4 group-7">0.1</span>',
          );
      });
    });
  });

  describe('isULA', () => {
    it('detects fc00::/7', () => {
      notationsToAddresseses([
        'fc00::',
        'fc00::1',
        'fcff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
        'fd00::',
        'fd12:3456:789a::1',
        'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      ]).forEach((topic) => {
        should.equal(topic.isULA(), true);
      });
    });

    it('rejects addresses outside fc00::/7 including fe80::/10 and global unicast', () => {
      notationsToAddresseses([
        '::',
        '::1',
        'fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
        'fe00::',
        'fe80::1',
        '2001:db8::1',
      ]).forEach((topic) => {
        should.equal(topic.isULA(), false);
      });
    });
  });

  describe('isUnspecified', () => {
    it('detects ::', () => {
      should.equal(new Address6('::').isUnspecified(), true);
    });

    it('rejects non-zero addresses', () => {
      notationsToAddresseses(['::1', '2001:db8::1', 'fc00::']).forEach((topic) => {
        should.equal(topic.isUnspecified(), false);
      });
    });
  });

  describe('isMapped4', () => {
    it('detects ::ffff:0:0/96 regardless of notation', () => {
      notationsToAddresseses([
        '::ffff:0:0',
        '::ffff:127.0.0.1',
        '::ffff:7f00:1',
        '::ffff:7f00:0001',
        '::ffff:c0a8:1',
        '::ffff:192.168.0.1',
        '::ffff:ffff:ffff',
      ]).forEach((topic) => {
        should.equal(topic.isMapped4(), true);
      });
    });

    it('rejects addresses outside ::ffff:0:0/96', () => {
      notationsToAddresseses([
        '::',
        '::1',
        '::1.2.3.4',
        '::1:ffff:0:0',
        '64:ff9b::192.0.2.1',
        '2001:db8::1',
        'fc00::',
      ]).forEach((topic) => {
        should.equal(topic.isMapped4(), false);
      });
    });

    it('agrees with is4 for IPv4-mapped addresses written in dotted-quad', () => {
      const dotted = new Address6('::ffff:127.0.0.1');
      const hex = new Address6('::ffff:7f00:1');

      should.equal(dotted.isMapped4(), true);
      should.equal(hex.isMapped4(), true);
      should.equal(dotted.is4(), true);
      should.equal(hex.is4(), false);
    });
  });

  describe('isDocumentation', () => {
    it('detects 2001:db8::/32', () => {
      notationsToAddresseses([
        '2001:db8::',
        '2001:db8::1',
        '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff',
      ]).forEach((topic) => {
        should.equal(topic.isDocumentation(), true);
      });
    });

    it('rejects addresses outside 2001:db8::/32', () => {
      notationsToAddresseses([
        '2001:db7:ffff:ffff:ffff:ffff:ffff:ffff',
        '2001:db9::',
        '2001::1',
        'fc00::',
      ]).forEach((topic) => {
        should.equal(topic.isDocumentation(), false);
      });
    });
  });

  describe('String helpers', () => {
    describe('spanLeadingZeroes', () => {
      it('should span leading zeroes', () => {
        const topic = v6.helpers.spanLeadingZeroes('0000:0000:4444:0001');

        topic.should.equal(
          '<span class="zero">0000</span>:' +
            '<span class="zero">0000</span>:4444:' +
            '<span class="zero">000</span>1',
        );
      });
    });

    describe('simpleGroup', () => {
      it('should pass through groups containing group-v4', () => {
        const topic = v6.helpers.simpleGroup(
          'ffff:<span class="hover-group group-v4 group-6">192.168</span>.<span class="hover-group group-v4 group-7">0.1</span>',
        );

        topic[0].should.equal('<span class="hover-group group-0">ffff</span>');

        // The group-v4 segment should pass through unchanged
        topic[1].should.equal(
          '<span class="hover-group group-v4 group-6">192.168</span>.<span class="hover-group group-v4 group-7">0.1</span>',
        );
      });

      it('should HTML-escape non-pass-through segments', () => {
        const topic = v6.helpers.simpleGroup('<b>bold</b>');

        topic[0].should.equal('<span class="hover-group group-0">&lt;b&gt;bold&lt;/b&gt;</span>');
      });
    });

    describe('spanAll', () => {
      it('should HTML-escape characters in the class attribute', () => {
        const topic = v6.helpers.spanAll('"');

        topic.should.equal('<span class="digit value-&quot; position-0">&quot;</span>');
      });

      it('should span leading zeroes', () => {
        const topic = v6.helpers.spanAll('001100');

        topic.should.equal(
          '<span class="digit value-0 position-0">' +
            '<span class="zero">0</span></span>' +
            '<span class="digit value-0 position-1">' +
            '<span class="zero">0</span></span>' +
            '<span class="digit value-1 position-2">1</span>' +
            '<span class="digit value-1 position-3">1</span>' +
            '<span class="digit value-0 position-4">' +
            '<span class="zero">0</span></span>' +
            '<span class="digit value-0 position-5">' +
            '<span class="zero">0</span></span>',
        );
      });

      it('should span leading zeroes with offset', () => {
        const topic = v6.helpers.spanAll('001100', 1);

        topic.should.equal(
          '<span class="digit value-0 position-1">' +
            '<span class="zero">0</span></span>' +
            '<span class="digit value-0 position-2">' +
            '<span class="zero">0</span></span>' +
            '<span class="digit value-1 position-3">1</span>' +
            '<span class="digit value-1 position-4">1</span>' +
            '<span class="digit value-0 position-5">' +
            '<span class="zero">0</span></span>' +
            '<span class="digit value-0 position-6">' +
            '<span class="zero">0</span></span>',
        );
      });
    });
  });

  // Regression tests for GHSA-22jq-vg5j-6vgg: IPv4-mapped (`::ffff:0:0/96`) and
  // NAT64 well-known (`64:ff9b::/96`) addresses must be classified by the IPv4
  // address they embed, not by their IPv6 wrapper. Before the fix every literal
  // below read as "Global unicast" / non-internal, bypassing any guard built on
  // these checks.
  describe('embedded-IPv4 classification (GHSA-22jq-vg5j-6vgg)', () => {
    describe('embeddedIPv4', () => {
      it('returns the embedded address for IPv4-mapped and NAT64 well-known', () => {
        const cases: [string, string][] = [
          ['::ffff:127.0.0.1', '127.0.0.1'],
          ['::ffff:7f00:1', '127.0.0.1'],
          ['::ffff:10.0.0.1', '10.0.0.1'],
          ['::ffff:169.254.169.254', '169.254.169.254'],
          ['::ffff:a9fe:a9fe', '169.254.169.254'],
          ['64:ff9b::7f00:1', '127.0.0.1'],
          ['64:ff9b::a9fe:a9fe', '169.254.169.254'],
        ];

        cases.forEach(([notation, expected]) => {
          const embedded = new Address6(notation).embeddedIPv4();
          should.exist(embedded);
          should.equal(embedded?.correctForm(), expected);
        });
      });

      it('returns null for addresses that embed no routable IPv4 address', () => {
        notationsToAddresseses([
          '::1',
          '::',
          '2001:db8::1',
          'fe80::1',
          'fc00::1',
          'ff02::1',
          '64:ff9b:1::1', // NAT64 local-use /48 has no single decoding; isPrivate() covers it
        ]).forEach((topic) => {
          should.equal(topic.embeddedIPv4(), null);
        });
      });
    });

    describe('isLoopback', () => {
      it('detects mapped/NAT64 loopback', () => {
        notationsToAddresseses([
          '::ffff:127.0.0.1',
          '::ffff:7f00:1',
          '::ffff:127.255.255.254',
          '64:ff9b::7f00:1',
        ]).forEach((topic) => {
          should.equal(topic.isLoopback(), true);
        });
      });

      it('still reports ::1 and rejects mapped public addresses', () => {
        should.equal(new Address6('::1').isLoopback(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isLoopback(), false);
      });
    });

    describe('isLinkLocal', () => {
      it('detects mapped/NAT64 cloud-metadata link-local', () => {
        notationsToAddresseses([
          '::ffff:169.254.169.254',
          '::ffff:a9fe:a9fe',
          '64:ff9b::a9fe:a9fe',
        ]).forEach((topic) => {
          should.equal(topic.isLinkLocal(), true);
        });
      });

      it('still reports native fe80::/10 and rejects mapped public addresses', () => {
        should.equal(new Address6('fe80::1').isLinkLocal(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isLinkLocal(), false);
      });

      // RFC 4291 §2.4 assigns the whole of fe80::/10 to link-local unicast, not
      // only the fe80::/64 that stateless autoconfiguration happens to land in.
      it('covers all of fe80::/10, not only fe80::/64', () => {
        notationsToAddresseses([
          'fe81::1',
          'fe8f::1',
          'fe90::1',
          'fea0::1',
          'febf::1',
          'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
          'fe80:0:0:1::1',
          'fe80::1:0:0:0:1',
        ]).forEach((topic) => {
          should.equal(topic.isLinkLocal(), true, topic.address);
        });
      });

      it('rejects the neighbors of fe80::/10', () => {
        notationsToAddresseses(['fe7f::1', 'fec0::1', 'fc00::1', 'ff02::1']).forEach((topic) => {
          should.equal(topic.isLinkLocal(), false, topic.address);
        });
      });
    });

    describe('isPrivate', () => {
      it('detects mapped RFC 1918 addresses', () => {
        notationsToAddresseses([
          '::ffff:10.0.0.1',
          '::ffff:172.16.5.5',
          '::ffff:192.168.1.1',
          '64:ff9b::c0a8:101', // ::ffff:192.168.1.1 over NAT64
        ]).forEach((topic) => {
          should.equal(topic.isPrivate(), true);
        });
      });

      it('detects native ULAs and rejects mapped public addresses', () => {
        should.equal(new Address6('fc00::1').isPrivate(), true);
        should.equal(new Address6('fd12:3456:789a::1').isPrivate(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isPrivate(), false);
        should.equal(new Address6('2001:db8::1').isPrivate(), false);
      });

      // RFC 8215 reserves 64:ff9b:1::/48 for local-use NAT64. An operator may
      // carve a prefix of any RFC 6052 length out of it, so there is no single
      // embedded IPv4 address to decode; the whole range is not globally
      // reachable and is private.
      it('detects the NAT64 local-use range 64:ff9b:1::/48 (RFC 8215)', () => {
        notationsToAddresseses([
          '64:ff9b:1::1',
          '64:ff9b:1:7f00:0:100::', // 127.0.0.1 under a /48 prefix
          '64:ff9b:1::7f00:1', // 127.0.0.1 under a /96 prefix
          '64:ff9b:1:a9fe:a9:fe00::', // 169.254.169.254 under a /48 prefix
          '64:ff9b:1::a9fe:a9fe', // 169.254.169.254 under a /96 prefix
          '64:ff9b:1:ffff:ffff:ffff:ffff:ffff',
        ]).forEach((topic) => {
          should.equal(topic.isPrivate(), true, topic.address);
        });
      });

      it('rejects the neighbors of 64:ff9b:1::/48', () => {
        notationsToAddresseses(['64:ff9b:0:ffff::1', '64:ff9b:2::1', '64:ff9c::1']).forEach(
          (topic) => {
            should.equal(topic.isPrivate(), false, topic.address);
          },
        );
      });
    });

    describe('offset', () => {
      it('moves by n and keeps the subnet mask', () => {
        should.equal(new Address6('2001:db8::/64').offset(1).correctForm(), '2001:db8::1');
        should.equal(new Address6('2001:db8::/64').offset(1).subnetMask, 64);
        should.equal(new Address6('2001:db8::1').offset(-1).correctForm(), '2001:db8::');
        should.equal(
          new Address6('2001:db8::').offset(BigInt(1) << BigInt(64)).correctForm(),
          '2001:db8:0:1::',
        );
        should.equal(
          new Address6('::').offset((BigInt(1) << BigInt(128)) - BigInt(1)).correctForm(),
          'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
        );
      });

      it('rejects leaving the address space or a non-integer n', () => {
        should.Throw(
          () => new Address6('ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff').offset(1),
          AddressError,
        );
        should.Throw(() => new Address6('::').offset(-1), AddressError);
        should.Throw(() => new Address6('::1').offset(0.5), AddressError);
        should.Throw(() => new Address6('::1').offset(NaN), AddressError);
        should.Throw(() => new Address6('::1').offset(2 ** 53), AddressError);
        should.Throw(() => new Address6('::1').offset(null as never), AddressError);
      });
    });

    describe('nextNetwork', () => {
      it('returns the network after this one with the same mask', () => {
        should.equal(
          new Address6('2001:db8::/64').nextNetwork().networkForm(),
          '2001:db8:0:1::/64',
        );
        should.equal(
          new Address6('2001:db8::abcd/64').nextNetwork().networkForm(),
          '2001:db8:0:1::/64',
        );
        should.equal(new Address6('2001:db8::/32').nextNetwork().networkForm(), '2001:db9::/32');
        should.equal(new Address6('::1').nextNetwork().correctForm(), '::2');
      });

      it('rejects the last network in the address space', () => {
        should.Throw(() => new Address6('ffff::/16').nextNetwork(), AddressError);
        should.Throw(() => new Address6('::/0').nextNetwork(), AddressError);
      });
    });

    describe('fromArpa with a prefix-length name', () => {
      it('returns the delegated network and round-trips reverseForm', () => {
        should.equal(
          Address6.fromArpa('8.b.d.0.1.0.0.2.ip6.arpa.').networkForm(),
          '2001:db8::/32',
        );
        should.equal(Address6.fromArpa('8.b.d.0.1.0.0.2.ip6.arpa').networkForm(), '2001:db8::/32');
        should.equal(Address6.fromArpa('8.b.d.0.1.0.0.2').networkForm(), '2001:db8::/32');
        should.equal(Address6.fromArpa('2.ip6.arpa.').networkForm(), '2000::/4');
      });

      it('accepts the suffix in any case, as DNS does', () => {
        should.equal(
          Address6.fromArpa('8.B.D.0.1.0.0.2.IP6.ARPA.').networkForm(),
          '2001:db8::/32',
        );
        should.equal(Address6.fromArpa('8.b.d.0.1.0.0.2.Ip6.Arpa').networkForm(), '2001:db8::/32');
        [
          '2001:db8::/32',
          '2001:db8:1234::/48',
          '2001:db8::/64',
          '2001:db8::1',
          'fe80::1/12',
        ].forEach((n) => {
          const address = new Address6(n);
          should.equal(
            Address6.fromArpa(address.reverseForm()).networkForm(),
            address.networkForm(),
            n,
          );
        });
      });

      it('still gives a /128 for a full-length name', () => {
        const full = Address6.fromArpa(
          '1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa.',
        );
        should.equal(full.correctForm(), '2001:db8::1');
        should.equal(full.subnetMask, 128);
      });

      it('rejects malformed names', () => {
        [
          '',
          '.',
          'ip6.arpa.',
          'g.ip6.arpa.',
          '1..2.ip6.arpa.',
          '12.ip6.arpa.',
          '1.0.0.127.in-addr.arpa.',
          `${'1.'.repeat(32)}1.ip6.arpa.`,
          '1.ip6.arpa..',
          ' 1.ip6.arpa.',
        ].forEach((s) => {
          should.Throw(() => Address6.fromArpa(s), AddressError, undefined, JSON.stringify(s));
        });
      });
    });

    describe('isDocumentation', () => {
      it('recognizes all three TEST-NET ranges in mapped and NAT64 well-known addresses', () => {
        for (const prefix of ['::ffff:', '64:ff9b::']) {
          for (const ip of ['192.0.2.1', '198.51.100.1', '203.0.113.1']) {
            const address = new Address6(prefix + ip);
            should.equal(address.isDocumentation(), true, address.address);
            should.equal(address.isGlobal(), false, address.address);
          }
          should.equal(new Address6(`${prefix}8.8.8.8`).isDocumentation(), false);
        }
      });

      it('detects 2001:db8::/32 and 3fff::/20 (RFC 9637)', () => {
        notationsToAddresseses([
          '2001:db8::1',
          '3fff::1',
          '3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff',
        ]).forEach((topic) => {
          should.equal(topic.isDocumentation(), true, topic.address);
        });
        should.equal(new Address6('3ffe:ffff::1').isDocumentation(), false);
        should.equal(new Address6('4000::1').isDocumentation(), false);
        should.equal(new Address6('3fff::1').getType(), 'Documentation');
      });
    });

    describe('isBenchmarking', () => {
      it('detects 2001:2::/48 and mapped 198.18.0.0/15', () => {
        should.equal(new Address6('2001:2::1').isBenchmarking(), true);
        should.equal(new Address6('2001:2:0:ffff::1').isBenchmarking(), true);
        should.equal(new Address6('2001:2:1::1').isBenchmarking(), false);
        should.equal(new Address6('::ffff:198.18.0.1').isBenchmarking(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isBenchmarking(), false);
        should.equal(new Address6('2001:2::1').getType(), 'Benchmarking');
      });
    });

    describe('isGlobal', () => {
      it('is false for every special-purpose block, named or not', () => {
        notationsToAddresseses([
          '::',
          '::1',
          '64:ff9b:1::1', // NAT64 local-use
          '100::1', // discard-only
          '100:0:0:1::1', // dummy prefix
          '2001::1', // Teredo
          '2001:1::4', // IETF protocol assignments
          '2001:2::1', // benchmarking
          '2001:10::1', // deprecated ORCHID, inherits 2001::/23
          '2001:db8::1',
          '2002::1', // 6to4
          '3fff::1',
          '5f00::1', // SRv6 SIDs
          'fec0::1', // deprecated site-local, reserved
          '::127.0.0.1', // deprecated IPv4-compatible, reserved
          '::2', // reserved ::/8
          '1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', // last address before 2000::/3
          '4000::1', // unallocated
          'fc00::1',
          'fe81::1',
          'ff02::1', // multicast
          '::ffff:10.0.0.1', // mapped private
          '::ffff:192.0.2.1', // mapped documentation
          '64:ff9b::7f00:1', // NAT64 well-known loopback
        ]).forEach((topic) => {
          should.equal(topic.isGlobal(), false, topic.address);
        });
      });

      it('honors the registry entries that are globally reachable inside 2001::/23', () => {
        notationsToAddresseses([
          '2001:1::1', // PCP anycast
          '2001:1::2', // TURN anycast
          '2001:1::3', // DNS-SD SRP anycast
          '2001:3::1', // AMT
          '2001:4:112::1', // AS112
          '2001:20::1', // ORCHIDv2
          '2001:30::1', // DETs
        ]).forEach((topic) => {
          should.equal(topic.isGlobal(), true, topic.address);
        });
      });

      it('is true for ordinary addresses, including mapped and NAT64 forms of them', () => {
        notationsToAddresseses([
          '2606:4700::1111',
          '2001:4860:4860::8888',
          '::ffff:8.8.8.8',
          '64:ff9b::808:808',
        ]).forEach((topic) => {
          should.equal(topic.isGlobal(), true, topic.address);
        });
      });

      it('ignores the address own subnet mask', () => {
        should.equal(new Address6('::1/0').isGlobal(), false);
        should.equal(new Address6('2606:4700::1111/0').isGlobal(), true);
      });
    });

    describe('isCGNAT', () => {
      it('detects mapped CGNAT and rejects everything else', () => {
        should.equal(new Address6('::ffff:100.64.0.1').isCGNAT(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isCGNAT(), false);
        should.equal(new Address6('2001:db8::1').isCGNAT(), false);
      });
    });

    describe('isBroadcast', () => {
      it('detects mapped broadcast and rejects everything else', () => {
        should.equal(new Address6('::ffff:255.255.255.255').isBroadcast(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isBroadcast(), false);
        should.equal(new Address6('2001:db8::1').isBroadcast(), false);
      });
    });

    describe('isUnspecified', () => {
      it('detects mapped 0.0.0.0 and rejects mapped non-zero addresses', () => {
        should.equal(new Address6('::ffff:0.0.0.0').isUnspecified(), true);
        should.equal(new Address6('::ffff:127.0.0.1').isUnspecified(), false);
      });
    });

    describe('isMulticast', () => {
      it('detects mapped IPv4 multicast and rejects mapped unicast', () => {
        should.equal(new Address6('::ffff:224.0.0.1').isMulticast(), true);
        should.equal(new Address6('::ffff:8.8.8.8').isMulticast(), false);
      });
    });

    describe('getType', () => {
      it('labels IPv4-mapped addresses', () => {
        should.equal(new Address6('::ffff:127.0.0.1').getType(), 'IPv4-mapped');
        should.equal(new Address6('::ffff:8.8.8.8').getType(), 'IPv4-mapped');
      });

      it('labels IPv4-translated addresses', () => {
        should.equal(new Address6('::ffff:0:127.0.0.1').getType(), 'IPv4-translated');
        should.equal(new Address6('::ffff:0:7f00:1').getType(), 'IPv4-translated');
      });

      it('labels only 2000::/3 as global unicast', () => {
        should.equal(new Address6('2400:cb00::1').getType(), 'Global unicast');
        should.equal(new Address6('4000::1').getType(), 'Reserved');
        should.equal(new Address6('1::').getType(), 'Reserved');
        should.equal(new Address6('e000::1').getType(), 'Reserved');
      });
    });

    it('a README-style SSRF guard blocks every mapped/NAT64 internal target', () => {
      // Mirrors the guard from the advisory PoC, now using Address6.isPrivate().
      function isBlocked(host: string): boolean {
        let address: Address6;

        try {
          address = new Address6(host);
        } catch {
          return false;
        }

        return (
          address.isLoopback() ||
          address.isLinkLocal() ||
          address.isPrivate() ||
          address.isCGNAT() ||
          address.isMulticast() ||
          address.isUnspecified() ||
          address.isBroadcast()
        );
      }

      [
        '::ffff:127.0.0.1',
        '::ffff:7f00:1',
        '::ffff:10.0.0.1',
        '::ffff:172.16.5.5',
        '::ffff:192.168.1.1',
        '::ffff:169.254.169.254',
        '::ffff:a9fe:a9fe',
        '::ffff:100.64.0.1',
        '::ffff:0.0.0.0',
        '::ffff:255.255.255.255',
        '64:ff9b::7f00:1',
        '64:ff9b::a9fe:a9fe',
      ].forEach((host) => {
        should.equal(isBlocked(host), true, `expected ${host} to be blocked`);
      });

      // Genuinely public hosts still pass through.
      ['::ffff:8.8.8.8', '2001:4860:4860::8888'].forEach((host) => {
        should.equal(isBlocked(host), false, `expected ${host} to be allowed`);
      });
    });
  });

  describe('classification ignores the address own subnet mask', () => {
    // A classifier answers a question about the address, so a CIDR suffix on
    // the input must not change the answer. Suffixes shorter than the
    // reference range's prefix are the interesting case.
    type Predicate =
      | 'isLoopback'
      | 'isLinkLocal'
      | 'isULA'
      | 'isPrivate'
      | 'isUnspecified'
      | 'isMulticast'
      | 'isMapped4'
      | 'isTeredo'
      | 'is6to4'
      | 'isDocumentation';

    const cases: [string, Predicate][] = [
      ['::1', 'isLoopback'],
      ['fe80::1', 'isLinkLocal'],
      ['fc00::1', 'isULA'],
      ['fc00::1', 'isPrivate'],
      ['::', 'isUnspecified'],
      ['ff02::1', 'isMulticast'],
      ['::ffff:1.2.3.4', 'isMapped4'],
      ['2001::1', 'isTeredo'],
      ['2002::1', 'is6to4'],
      ['2001:db8::1', 'isDocumentation'],
      // IPv4-mapped and NAT64 normalization (GHSA-22jq-vg5j-6vgg) must also
      // survive a suffix, otherwise that fix is trivially undone.
      ['::ffff:127.0.0.1', 'isLoopback'],
      ['::ffff:10.0.0.1', 'isPrivate'],
      ['::ffff:169.254.169.254', 'isLinkLocal'],
      ['64:ff9b::7f00:1', 'isLoopback'],
      ['64:ff9b::a9fe:a9fe', 'isLinkLocal'],
    ];

    it('classifies the host identically with and without a /0 suffix', () => {
      cases.forEach(([notation, method]) => {
        should.equal(new Address6(notation)[method](), true, `${notation} ${method}`);
        should.equal(new Address6(`${notation}/0`)[method](), true, `${notation}/0 ${method}`);
      });
    });

    it('classifies the host identically for every prefix length', () => {
      for (let prefix = 0; prefix <= 128; prefix++) {
        should.equal(new Address6(`::1/${prefix}`).isLoopback(), true, `::1/${prefix}`);
        should.equal(new Address6(`fc00::1/${prefix}`).isPrivate(), true, `fc00::1/${prefix}`);
        should.equal(
          new Address6(`::ffff:127.0.0.1/${prefix}`).isLoopback(),
          true,
          `::ffff:127.0.0.1/${prefix}`,
        );
      }
    });

    it('reports getType by the host bits regardless of suffix', () => {
      should.equal(new Address6('::1/0').getType(), 'Loopback');
      should.equal(new Address6('fe80::1/0').getType(), 'Link-local unicast');
      should.equal(new Address6('fc00::1/0').getType(), 'Unique local');
      should.equal(new Address6('::ffff:127.0.0.1/0').getType(), 'IPv4-mapped');
    });

    it('does not start misclassifying public addresses', () => {
      for (let prefix = 0; prefix <= 128; prefix++) {
        const address = new Address6(`2001:4860:4860::8888/${prefix}`);
        should.equal(address.isLoopback(), false, `/${prefix}`);
        should.equal(address.isPrivate(), false, `/${prefix}`);
        should.equal(address.isULA(), false, `/${prefix}`);
        should.equal(address.isMulticast(), false, `/${prefix}`);
        should.equal(address.isMapped4(), false, `/${prefix}`);
      }
    });
  });

  describe('isInSubnet retains subnet-containment semantics', () => {
    // isInSubnet answers "is my network inside yours", which is a different
    // question from classification and must keep rejecting wider networks.
    it('reports a wider network as not contained in a narrower one', () => {
      should.equal(new Address6('::1/0').isInSubnet(new Address6('::1/128')), false);
      should.equal(new Address6('fc00::/7').isInSubnet(new Address6('fc00::/16')), false);
    });

    it('still reports genuine containment', () => {
      should.equal(new Address6('fc00::/16').isInSubnet(new Address6('fc00::/7')), true);
      should.equal(new Address6('::1/128').isInSubnet(new Address6('::/0')), true);
      should.equal(new Address6('2001::/16').isInSubnet(new Address6('fc00::/7')), false);
    });
  });

  describe('containment across address families', () => {
    // mask() is a bit string of the family's width, and the leading bits of
    // a 32-bit string can coincide with those of a 128-bit one: a00::1 and
    // 10.0.0.0/8 both mask to 00001010. An address of one family is never
    // inside a network of the other.
    const pairs: Array<[Address4 | Address6, Address4 | Address6]> = [
      [new Address6('a00::1'), new Address4('10.0.0.0/8')],
      [new Address4('10.0.0.1'), new Address6('a00::/8')],
      [new Address4('32.0.0.1'), new Address6('2000::/3')],
      [new Address6('::ffff:10.0.0.1'), new Address4('10.0.0.0/8')],
      [new Address4('10.0.0.1'), new Address6('::ffff:10.0.0.0/104')],
      [new Address4('0.0.0.0/0'), new Address6('::/0')],
      [new Address6('::/0'), new Address4('0.0.0.0/0')],
    ];

    it('isInSubnet is false for an address of the other family', () => {
      for (const [address, network] of pairs) {
        should.equal(
          address.isInSubnet(network),
          false,
          `${address.address} in ${network.address}`,
        );
      }
    });

    it('isHostInSubnet is false for an address of the other family', () => {
      for (const [address, network] of pairs) {
        should.equal(
          address.isHostInSubnet(network),
          false,
          `${address.address} in ${network.address}`,
        );
      }
    });

    it('still reports containment once the address is converted', () => {
      should.equal(
        new Address6('::ffff:10.0.0.1').to4().isInSubnet(new Address4('10.0.0.0/8')),
        true,
      );
      should.equal(
        Address6.fromAddress4('10.0.0.1').isInSubnet(new Address6('::ffff:10.0.0.0/104')),
        true,
      );
    });
  });

  describe('toByteArray', () => {
    it('always returns 16 bytes, including for addresses with leading zero bytes', () => {
      // RFC 4291 section 2: an IPv6 address is a 128-bit (16-octet) identifier,
      // so its byte array must always be 16 bytes long.
      new Address6('::').toByteArray().length.should.equal(16);
      new Address6('::1').toByteArray().length.should.equal(16);
      new Address6('::ffff:192.168.0.1').toByteArray().length.should.equal(16);
      new Address6('64:ff9b::c000:221').toByteArray().length.should.equal(16);
      new Address6('a:b:c:d:e:f:0:1').toByteArray().length.should.equal(16);
      new Address6('::1').toUnsignedByteArray().length.should.equal(16);
    });

    it('preserves the high-order zero bytes', () => {
      new Address6('::1')
        .toByteArray()
        .should.deep.equal([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
      new Address6('::ffff:192.168.0.1')
        .toByteArray()
        .should.deep.equal([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 192, 168, 0, 1]);
    });
  });

  describe('fromByteArray', () => {
    const zeros = (count: number) => Array(count).fill(0);

    it('parses a valid 16-byte array', () => {
      should.equal(
        Address6.fromByteArray([32, 1, 13, 184, ...zeros(12)]).correctForm(),
        '2001:db8::',
      );
      should.equal(Address6.fromByteArray([...zeros(15), 1]).correctForm(), '::1');
      should.equal(
        Address6.fromByteArray(Array(16).fill(255)).correctForm(),
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      );
    });

    it('round-trips through toByteArray', () => {
      const topic = new Address6('2001:db8::1');

      Address6.fromByteArray(topic.toByteArray()).correctForm().should.equal(topic.correctForm());
    });

    it('folds signed bytes to their unsigned equivalent', () => {
      // An Int8Array or a Java byte[] carries 128 to 255 as -128 to -1.
      should.equal(
        Address6.fromByteArray(Array(16).fill(-1)).correctForm(),
        'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
      );
      should.equal(Address6.fromByteArray([-1, ...zeros(15)]).correctForm(), 'ff00::');
      should.equal(Address6.fromByteArray([-128, ...zeros(15)]).correctForm(), '8000::');
    });

    it('throws unless given exactly 16 bytes', () => {
      // RFC 4291 section 2: an IPv6 address is exactly 16 octets.
      should.Throw(() => Address6.fromByteArray([]), 'IPv6 addresses require exactly 16 bytes');
      should.Throw(
        () => Address6.fromByteArray([1, 2, 3]),
        'IPv6 addresses require exactly 16 bytes',
      );
      // A 17-byte array with a leading zero has the same magnitude as the
      // 16-byte value, so bounds-checking the folded BigInt never catches it.
      should.Throw(
        () => Address6.fromByteArray([...zeros(16), 1]),
        'IPv6 addresses require exactly 16 bytes',
      );
    });

    it('throws for bytes outside -128 to 255', () => {
      // 300 in the low byte stays under 2**128-1, so a result-only bound misses it.
      should.Throw(
        () => Address6.fromByteArray([...zeros(15), 300]),
        'All bytes must be integers between -128 and 255',
      );
      should.Throw(
        () => Address6.fromByteArray([256, ...zeros(15)]),
        'All bytes must be integers between -128 and 255',
      );
      // -129 would fold to 127 rather than to anything the caller meant.
      should.Throw(
        () => Address6.fromByteArray([-129, ...zeros(15)]),
        'All bytes must be integers between -128 and 255',
      );
    });

    it('throws for non-integer bytes', () => {
      should.Throw(
        () => Address6.fromByteArray([1.5, ...zeros(15)]),
        'All bytes must be integers between -128 and 255',
      );
      should.Throw(
        () => Address6.fromByteArray([Number.NaN, ...zeros(15)]),
        'All bytes must be integers between -128 and 255',
      );
    });
  });

  describe('fromUnsignedByteArray', () => {
    const zeros = (count: number) => Array(count).fill(0);

    it('parses a valid 16-byte array', () => {
      Address6.fromUnsignedByteArray([32, 1, 13, 184, ...zeros(12)])
        .correctForm()
        .should.equal('2001:db8::');
    });

    it('round-trips through toUnsignedByteArray', () => {
      const topic = new Address6('ffff::1');

      Address6.fromUnsignedByteArray(topic.toUnsignedByteArray())
        .correctForm()
        .should.equal(topic.correctForm());
    });

    it('throws unless given exactly 16 bytes', () => {
      should.Throw(
        () => Address6.fromUnsignedByteArray([]),
        'IPv6 addresses require exactly 16 bytes',
      );
      should.Throw(
        () => Address6.fromUnsignedByteArray([1, 2, 3]),
        'IPv6 addresses require exactly 16 bytes',
      );
      should.Throw(
        () => Address6.fromUnsignedByteArray([...zeros(16), 1]),
        'IPv6 addresses require exactly 16 bytes',
      );
    });

    it('throws for bytes outside 0 to 255, signed values included', () => {
      should.Throw(
        () => Address6.fromUnsignedByteArray([...zeros(15), 300]),
        'All bytes must be integers between 0 and 255',
      );
      should.Throw(
        () => Address6.fromUnsignedByteArray([-1, ...zeros(15)]),
        'All bytes must be integers between 0 and 255',
      );
    });

    it('throws for non-integer bytes', () => {
      should.Throw(
        () => Address6.fromUnsignedByteArray([1.5, ...zeros(15)]),
        'All bytes must be integers between 0 and 255',
      );
    });
  });

  describe('an address with more than one subnet suffix', () => {
    // RE_SUBNET_STRING anchors on the end of the address, so it strips only
    // the trailing suffix. Anything left over is malformed and must be
    // rejected rather than parsed as an address group, which produced a NaN
    // group and a correctForm() of '::NaN'. Address4 already rejects the
    // equivalent '10.0.0.1/8/16'.
    const malformed = ['::/0/1', '::1/64/8', 'fe80::/10/64', '2001:db8::1/32/16'];

    it('is rejected by isValid', () => {
      malformed.forEach((notation) => {
        should.equal(Address6.isValid(notation), false, notation);
      });
    });

    it('throws from the constructor', () => {
      malformed.forEach((notation) => {
        should.Throw(() => new Address6(notation), AddressError, undefined, notation);
      });
    });

    it('never leaves NaN in a parsed group', () => {
      malformed.forEach((notation) => {
        try {
          const address = new Address6(notation);
          address.parsedAddress.forEach((group) => {
            should.equal(group.includes('NaN'), false, `${notation} -> ${group}`);
          });
          should.equal(address.correctForm().includes('NaN'), false, notation);
        } catch {
          // Throwing is the expected outcome.
        }
      });
    });

    it('still accepts a single suffix', () => {
      should.equal(new Address6('::/0').subnetMask, 0);
      should.equal(new Address6('::1/128').subnetMask, 128);
      should.equal(new Address6('fe80::/10').subnetMask, 10);
      should.equal(new Address6('fe80::1%eth0/64').subnetMask, 64);
    });
  });
});
